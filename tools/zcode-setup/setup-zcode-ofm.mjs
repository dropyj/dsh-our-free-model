#!/usr/bin/env node
/**
 * setup-zcode-ofm.mjs — 把 Our Free Model (dsh-our-free-model) 一键接入 ZCode
 *
 * 做什么：
 *   1. 找到本机 OFM 独立服务的数据目录，读出它自己的 API Key（forwardKey，不打印明文）
 *   2. 探测 OFM 服务实际端口（/health），再用 Key 拉取 /v1/models 模型清单
 *   3. 把一个自定义供应商（kind: openai-compatible）合并写入 ZCode 配置
 *      ~/.zcode/v2/config.json（Windows: %USERPROFILE%\.zcode\v2\config.json）
 *      写入前自动备份原文件，不动其它供应商和配置项；可重复运行（幂等更新）
 *
 * 前置条件：
 *   - Node.js >= 18（OFM 本身要求 Node ^22.19 || >=24，装过 OFM 就一定有）
 *   - OFM 独立服务已启动过至少一次（生成过 ~/.our-free-model/settings.json），
 *     并且配置时服务正在运行：
 *         在 dsh-our-free-model 仓库根目录执行  npm run start:standalone
 *   - 如果你用的是装在 dsh 里的插件网关（端口 18899），加 --plugin-gateway
 *
 * 常用参数：
 *   --ofm-home <dir>     OFM 数据目录（默认 $OFM_HOME 或 ~/.our-free-model）
 *   --ofm-url <url>      直接指定 OFM 接口根地址，如 http://127.0.0.1:18900
 *                        （指定后跳过端口探测；Key 仍从 --ofm-home 读，除非同时给 --api-key）
 *   --api-key <key>      直接指定 OFM 的 API Key（不建议：会留在命令历史里）
 *   --plugin-gateway     改探 dsh 插件网关端口 18899，Key 从 DSH 的 OFM 数据目录读
 *   --zcode-config <f>   ZCode 配置文件路径（默认 ~/.zcode/v2/config.json）
 *   --provider-id <id>   供应商 ID（默认 our-free-model；已存在同名条目会被更新）
 *   --name <name>        供应商显示名（默认 "Our Free Model"）
 *   --models <a,b,c>     只写入指定模型 ID（默认写入 /v1/models 返回的全部）
 *   --default-context <n>  上游没给上下文长度时的兜底值（默认 128000）
 *   --default-output <n>   上游没给最大输出时的兜底值（默认 16384）
 *   --dry-run            只打印将写入的内容，不落盘、不备份
 *   --force              OFM 服务连不上时也照常写配置（模型清单为空时需配合 --models）
 *   --uninstall          删除本脚本写入的供应商条目（同样先备份）
 *   --help               显示本说明
 */

import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync, copyFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, dirname } from 'node:path';

const args = process.argv.slice(2);
function flag(name) { return args.includes(name); }
function opt(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
if (flag('--help') || flag('-h')) {
  console.log(readFileSync(new URL(import.meta.url), 'utf8').split('*/')[0].replace(/^\/\*\*?/m, '').trim());
  process.exit(0);
}

const PROVIDER_ID = opt('--provider-id', 'our-free-model');
const PROVIDER_NAME = opt('--name', 'Our Free Model');
const DEFAULT_CONTEXT = parseInt(opt('--default-context', '128000'), 10);
const DEFAULT_OUTPUT = parseInt(opt('--default-output', '16384'), 10);
const DRY_RUN = flag('--dry-run');
const FORCE = flag('--force');

function die(msg, code = 1) { console.error(`\n✗ ${msg}`); process.exit(code); }
function info(msg) { console.log(msg); }
function maskKey(k) { return k.length <= 8 ? '****' : `${k.slice(0, 4)}…${k.slice(-2)}（共 ${k.length} 字符）`; }

/* ---------------- 1. 定位 OFM 数据目录与 Key ---------------- */

const pluginGateway = flag('--plugin-gateway');
const defaultOfmHome = pluginGateway
  ? join(homedir(), '.dsh', 'our-free-model')
  : join(homedir(), '.our-free-model');
const ofmHome = opt('--ofm-home', process.env.OFM_HOME || defaultOfmHome);

let apiKey = opt('--api-key', null);
let settings = null;
const settingsPath = join(ofmHome, 'settings.json');
if (!apiKey) {
  if (!existsSync(settingsPath)) {
    die(`在 ${settingsPath} 找不到 OFM 的 settings.json。\n` +
      `  请先在 dsh-our-free-model 仓库根目录运行一次：npm run start:standalone\n` +
      `  （独立服务的数据目录可用 --ofm-home 指定；dsh 插件网关请加 --plugin-gateway）`);
  }
  try { settings = JSON.parse(readFileSync(settingsPath, 'utf8')); }
  catch { die(`${settingsPath} 不是合法 JSON，无法读取 forwardKey。`); }
  apiKey = settings.forwardKey;
  if (!apiKey) die(`${settingsPath} 里没有 forwardKey 字段。请确认独立服务已完整启动过一次，或在管理页「API 接入」里查看密钥。`);
}
info(`✓ 已读取 OFM API Key：${maskKey(apiKey)}（来自 ${settingsPath}）`);

/* ---------------- 2. 探测 OFM 服务地址并拉模型清单 ---------------- */

async function tryFetch(url, headers = {}, timeoutMs = 2500) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try { return await fetch(url, { headers, signal: ctl.signal }); }
  catch { return null; }
  finally { clearTimeout(t); }
}

async function discoverBaseUrl() {
  const explicit = opt('--ofm-url', null);
  if (explicit) return explicit.replace(/\/+$/, '');
  const candidates = [];
  // settings.json 里任何像端口的字段都试一遍（字段名随版本变化，不写死）
  if (settings) {
    for (const [k, v] of Object.entries(settings)) {
      if (/port/i.test(k) && Number.isInteger(v) && v > 0 && v < 65536) candidates.push(v);
    }
  }
  candidates.push(pluginGateway ? 18899 : 18900);
  if (!pluginGateway) candidates.push(18899);
  const uniq = [...new Set(candidates)];
  for (const port of uniq) {
    const res = await tryFetch(`http://127.0.0.1:${port}/health`);
    if (res && res.ok) { info(`✓ OFM 服务在线：http://127.0.0.1:${port}`); return `http://127.0.0.1:${port}`; }
  }
  return null;
}

function modelEntry(m) {
  const limit = {
    context: m.context_length ?? m.contextLength ?? m.limit?.context ?? m.max_context_tokens ?? DEFAULT_CONTEXT,
    output: m.max_output_tokens ?? m.limit?.output ?? m.max_tokens ?? DEFAULT_OUTPUT,
  };
  const inputs = new Set(['text']);
  const rawIn = m.modalities?.input ?? m.architecture?.input_modalities ?? m.capabilities?.input ?? [];
  if (Array.isArray(rawIn) && rawIn.includes('image')) inputs.add('image');
  if (m.vision === true || m.supports_vision === true) inputs.add('image');
  return { limit, modalities: { input: [...inputs], output: ['text'] } };
}

let baseUrl = await discoverBaseUrl();
let models = {};
const onlyModels = opt('--models', null)?.split(',').map(s => s.trim()).filter(Boolean);

if (baseUrl) {
  const res = await tryFetch(`${baseUrl}/v1/models`, { Authorization: `Bearer ${apiKey}` }, 8000);
  if (!res || !res.ok) {
    if (!FORCE) die(`已连上 ${baseUrl}，但 GET /v1/models 返回 ${res ? res.status : '无响应'}。Key 可能已被轮换，请重启 OFM 独立服务后重试，或加 --force 强行写配置。`);
    console.error(`⚠ GET /v1/models 失败（${res ? res.status : '无响应'}），--force 生效：继续写配置。`);
  } else {
    const body = await res.json().catch(() => null);
    const list = Array.isArray(body?.data) ? body.data : [];
    for (const m of list) {
      if (!m?.id) continue;
      if (onlyModels && !onlyModels.includes(m.id)) continue;
      models[m.id] = modelEntry(m);
    }
    info(`✓ 从 /v1/models 拿到 ${Object.keys(models).length} 个模型`);
  }
} else {
  if (!FORCE) {
    die(`在候选端口上没探到 OFM 服务（/health 无响应）。\n` +
      `  请先启动独立服务：在 dsh-our-free-model 仓库根目录执行 npm run start:standalone\n` +
      `  若服务跑在其它地址，用 --ofm-url 指定；确认要先写配置再启动服务可加 --force（并用 --models 列出模型）。`, 2);
  }
  console.error('⚠ OFM 服务未在线，--force 生效：按默认地址写配置，之后请确保服务端口一致。');
  baseUrl = `http://127.0.0.1:${pluginGateway ? 18899 : 18900}`;
}
if (onlyModels) for (const id of onlyModels) if (!models[id]) models[id] = { limit: { context: DEFAULT_CONTEXT, output: DEFAULT_OUTPUT }, modalities: { input: ['text'], output: ['text'] } };
if (Object.keys(models).length === 0) die('模型清单为空，已中止（没有模型写进 ZCode 也用不了）。请确认 OFM 服务里有可用模型，或用 --models 手工指定。');

const baseURL = `${baseUrl}/v1`;

/* ---------------- 3. 合并写入 ZCode 配置 ---------------- */

const zcodeConfigPath = opt('--zcode-config', join(homedir(), '.zcode', 'v2', 'config.json'));
let config = {};
if (existsSync(zcodeConfigPath)) {
  try { config = JSON.parse(readFileSync(zcodeConfigPath, 'utf8')); }
  catch { die(`${zcodeConfigPath} 不是合法 JSON，为避免覆盖你的现有配置已中止。请先手工修复该文件。`); }
} else {
  info(`· ZCode 配置文件不存在，将新建：${zcodeConfigPath}\n  （提示：若 ZCode 从未生成过此文件，建议先在 ZCode 里随便完成一次设置让它生成，再运行本脚本）`);
}
if (typeof config !== 'object' || config === null || Array.isArray(config)) die('ZCode 配置顶层不是对象，已中止。');
if (!config.provider || typeof config.provider !== 'object') config.provider = {};

if (flag('--uninstall')) {
  if (!config.provider[PROVIDER_ID]) die(`ZCode 配置里没有供应商 ${PROVIDER_ID}，无需卸载。`, 0);
  delete config.provider[PROVIDER_ID];
} else {
  config.provider[PROVIDER_ID] = {
    name: PROVIDER_NAME,
    kind: 'openai-compatible',
    options: { apiKey, baseURL, apiKeyRequired: true },
    enabled: true,
    source: 'custom',
    models,
  };
}

if (DRY_RUN) {
  info('\n--- --dry-run：将写入的供应商条目预览（Key 已打码）---');
  const preview = flag('--uninstall') ? '(删除该供应商)' : { ...config.provider[PROVIDER_ID], options: { ...config.provider[PROVIDER_ID].options, apiKey: maskKey(apiKey) } };
  console.log(JSON.stringify(preview, null, 2));
  info(`\n目标文件：${zcodeConfigPath}（dry-run 未落盘）`);
  process.exit(0);
}

mkdirSync(dirname(zcodeConfigPath), { recursive: true });
let backupPath = null;
if (existsSync(zcodeConfigPath)) {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  backupPath = `${zcodeConfigPath}.bak-ofm-${stamp}`;
  copyFileSync(zcodeConfigPath, backupPath);
}
const tmpPath = `${zcodeConfigPath}.tmp-ofm`;
writeFileSync(tmpPath, JSON.stringify(config, null, 2) + '\n', 'utf8');
renameSync(tmpPath, zcodeConfigPath);

if (flag('--uninstall')) {
  info(`\n✓ 已从 ZCode 配置删除供应商 ${PROVIDER_ID}`);
} else {
  info(`\n✓ 已写入 ZCode 配置：供应商「${PROVIDER_NAME}」(id: ${PROVIDER_ID})`);
  info(`  Base URL：${baseURL}（Chat Completions）`);
  info(`  模型 ${Object.keys(models).length} 个：${Object.keys(models).slice(0, 8).join(', ')}${Object.keys(models).length > 8 ? ' …' : ''}`);
}
if (backupPath) info(`  原配置备份：${backupPath}`);
info('\n下一步：重启 ZCode（或新开会话），在顶部模型下拉里选 Our Free Model 的模型即可。');
info('注意：ZCode 运行时请保持 OFM 独立服务开着；服务停了模型就会调不通。');
