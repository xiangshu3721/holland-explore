// 历史列表再分享：从真实 js/app.js 抽取 hollandShareKey / shareLinkFor /
// copyText / copyTextFallback / copyShareLink 以及 openHistory 里列表按钮的
// gating 表达式，用桩 localStorage / clipboard / document 验证。
// key 公式必须与结果页云端提交（js/cloud-share.js 的 mount）完全一致：
// hollandNickname 归一化昵称 + answersInBankOrder 按题库顺序重排答案，
// 再拼 HollandCloudClient.hollandOrderKey。只测列表再分享的逻辑，不测整页渲染。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const src = await readFile(new URL("./app.js", import.meta.url), "utf8");

// 按函数名抽取完整函数源码（含嵌套花括号）。
function extractFn(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `missing ${name}`);
  const brace = source.indexOf("{", start);
  let depth = 0;
  for (let i = brace; i < source.length; i++) {
    if (source[i] === "{") depth++;
    else if (source[i] === "}") {
      depth--;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unbalanced braces in ${name}`);
}

function memoryStorage(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    getItem(key) { return data.has(key) ? data.get(key) : null; },
    setItem(key, value) { data.set(key, String(value)); },
    removeItem(key) { data.delete(key); },
  };
}

const LINKS_KEY = "rk.cloud.links.v1";
const HIST_KEY = "holland_explore.history";
const URL_A = "https://xiangshu3721.github.io/mindtest-web/r/#AAA111.bbb222ccc333ddd444";

function seedLinks(items) {
  return { [LINKS_KEY]: JSON.stringify({ v: 1, items }) };
}

// 载入真实的题库 + 云端 key 函数，再抽取 app.js 里的再分享函数。
// copyShareLink 还引用 app.js 顶层的 get(K_HIST) 与 openHistory，这里给桩实现。
function loadHelpers(storage, navigatorStub, documentStub) {
  const sandbox = {
    console,
    setTimeout,
    clearTimeout,
    Date,
    Math,
    JSON,
    Intl,
    Number,
    String,
    Object,
    Array,
    Boolean,
    Error,
    Uint8Array,
    btoa: globalThis.btoa,
    atob: globalThis.atob,
    crypto: globalThis.crypto,
    isFinite,
    isNaN,
    Promise,
    localStorage: storage,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  if (navigatorStub !== undefined) sandbox.navigator = navigatorStub;
  if (documentStub !== undefined) sandbox.document = documentStub;
  vm.createContext(sandbox);
  for (const name of ["questions.js", "cloud-client.js", "cloud-payload.js"]) {
    vm.runInContext(readFileSync(new URL(`./${name}`, import.meta.url), "utf8"), sandbox, { filename: name });
  }
  // shareLinkFor 引用 app.js 顶层的 LINKS_KEY：从真实文件抽取同一行声明。
  const keyDecl = src.match(/var LINKS_KEY\s*=\s*"[^"]+";/);
  assert.ok(keyDecl, "LINKS_KEY declaration missing in app.js");
  vm.runInContext(keyDecl[0], sandbox);
  vm.runInContext(`
    var K_HIST = ${JSON.stringify(HIST_KEY)};
    var shareCopyTimer = 0;
    var openHistoryCalls = 0;
    function get(k) { try { var v = localStorage.getItem(k); return v == null ? undefined : JSON.parse(v); } catch (e) { return undefined; } }
    function openHistory() { openHistoryCalls++; }
  `, sandbox);
  for (const name of ["hollandShareKey", "shareLinkFor", "copyTextFallback", "copyText", "copyShareLink"]) {
    vm.runInContext(extractFn(src, name), sandbox, { filename: `app.js:${name}` });
  }
  return sandbox;
}

// 按题库顺序生成 60 个 1–5 的答案对象；reverse=true 时按相反顺序插入键，
// 验证 key 推导与对象键的插入顺序无关。
function makeAnswers(sandbox, seed = 0, reverse = false) {
  const bank = sandbox.HOLLAND_QUESTIONS;
  const ids = bank.map((q) => q.id);
  if (reverse) ids.reverse();
  const out = {};
  for (const id of ids) {
    const i = bank.findIndex((q) => q.id === id);
    out[id] = ((i + seed) % 5) + 1;
  }
  return out;
}

function bankList(sandbox, seed = 0) {
  return sandbox.HOLLAND_QUESTIONS.map((_, i) => ((i + seed) % 5) + 1);
}

test("分享 key 与云端提交的 key 公式完全一致", () => {
  const sb = loadHelpers(memoryStorage());
  const rec = { id: "h1", nick: "  小\u0001林  明  ", answers: makeAnswers(sb, 0) };
  const expectedList = bankList(sb, 0).join(",");
  // hollandNickname：去控制字符、压空格、trim（"  小\u0001林  明  " → "小林 明"）。
  assert.equal(vm.runInContext(`hollandShareKey(${JSON.stringify(rec)})`, sb), `holland:小林 明:${expectedList}`);
  // 与云端 client 的 hollandOrderKey 逐项对照。
  const viaClient = vm.runInContext(
    `HollandCloudClient.hollandOrderKey(HollandCloudPayload.hollandNickname("  小\\u0001林  明  "), HollandCloudPayload.answersInBankOrder(${JSON.stringify(rec.answers)}).list)`,
    sb,
  );
  assert.equal(vm.runInContext(`hollandShareKey(${JSON.stringify(rec)})`, sb), viaClient);
});

test("答案按题库重排，与历史记录里 answers 对象的键顺序无关", () => {
  const sb = loadHelpers(memoryStorage());
  const ordered = { id: "h1", nick: "小林", answers: makeAnswers(sb, 2) };
  const reversed = { id: "h2", nick: "小林", answers: makeAnswers(sb, 2, true) };
  const k1 = vm.runInContext(`hollandShareKey(${JSON.stringify(ordered)})`, sb);
  const k2 = vm.runInContext(`hollandShareKey(${JSON.stringify(reversed)})`, sb);
  assert.equal(k1, k2);
  assert.equal(k1, `holland:小林:${bankList(sb, 2).join(",")}`);
  // 改其中一题的答案，key 必须变（不是按昵称+分数模糊匹配）。
  const changed = { id: "h3", nick: "小林", answers: makeAnswers(sb, 2) };
  changed.answers.Q37 = changed.answers.Q37 === 5 ? 1 : 5;
  assert.notEqual(vm.runInContext(`hollandShareKey(${JSON.stringify(changed)})`, sb), k1);
});

test("昵称归一化：截 12 字；缺 nick 或缺答案时不推导 key", () => {
  const sb = loadHelpers(memoryStorage());
  const long = { id: "h1", nick: "一二三四五六七八九十十一十二十三十四十五", answers: makeAnswers(sb, 0) };
  const k = vm.runInContext(`hollandShareKey(${JSON.stringify(long)})`, sb);
  assert.ok(k.startsWith("holland:一二三四五六七八九十十一:"));
  assert.equal(vm.runInContext(`hollandShareKey(${JSON.stringify({ id: "h1", answers: makeAnswers(sb, 0) })} )`, sb), null);
  assert.equal(vm.runInContext(`hollandShareKey(${JSON.stringify({ id: "h1", nick: "   " , answers: makeAnswers(sb, 0) })} )`, sb), null);
  assert.equal(vm.runInContext(`hollandShareKey(${JSON.stringify({ id: "h1", nick: "小林" })} )`, sb), null);
  assert.equal(vm.runInContext(`hollandShareKey(${JSON.stringify({ id: "h1", nick: "小林", answers: null })} )`, sb), null);
  assert.equal(vm.runInContext(`hollandShareKey(null)`, sb), null);
  // 缺一题 / 有非法值（0、6）时 answersInBankOrder 返回 null，key 不推导。
  const missing = { id: "h1", nick: "小林", answers: makeAnswers(sb, 0) };
  delete missing.answers.Q37;
  assert.equal(vm.runInContext(`hollandShareKey(${JSON.stringify(missing)})`, sb), null);
  const bad = { id: "h1", nick: "小林", answers: makeAnswers(sb, 0) };
  bad.answers.Q01 = 6;
  assert.equal(vm.runInContext(`hollandShareKey(${JSON.stringify(bad)})`, sb), null);
});

test("shareLinkFor 只在有效链接时返回 URL", () => {
  const sb0 = loadHelpers(memoryStorage());
  const rec = { id: "h1", nick: "小林", answers: makeAnswers(sb0, 0) };
  const key = vm.runInContext(`hollandShareKey(${JSON.stringify(rec)})`, sb0);
  const cases = [
    [{ [key]: { reportId: "rpt_AAA", reportUrl: URL_A, status: "active" } }, URL_A],
    [{ [key]: { reportId: "rpt_AAA", reportUrl: URL_A, status: "revoked" } }, null],
    [{ [key]: { reportId: "rpt_AAA", status: "active" } }, null],
    [{ [key]: { reportId: "rpt_AAA", reportUrl: "", status: "active" } }, null],
    [{ "holland:别人:1,2,3": { reportId: "rpt_BBB", reportUrl: URL_A, status: "active" } }, null],
    [{}, null],
  ];
  for (const [items, expected] of cases) {
    const sb = loadHelpers(memoryStorage(seedLinks(items)));
    assert.equal(vm.runInContext(`shareLinkFor(${JSON.stringify(rec)})`, sb), expected);
  }
  const sbEmpty = loadHelpers(memoryStorage());
  assert.equal(vm.runInContext(`shareLinkFor(${JSON.stringify(rec)})`, sbEmpty), null);
  const sbCorrupt = loadHelpers(memoryStorage({ [LINKS_KEY]: "{not json" }));
  assert.equal(vm.runInContext(`shareLinkFor(${JSON.stringify(rec)})`, sbCorrupt), null);
});

test("copyText 优先用剪贴板，失败或缺失时走 textarea 兜底", async () => {
  let captured = null;
  const sbClip = loadHelpers(memoryStorage(), {
    clipboard: { writeText: async (t) => { captured = t; } },
  });
  const okClip = await vm.runInContext(`copyText(${JSON.stringify(URL_A)})`, sbClip);
  assert.equal(okClip, true);
  assert.equal(captured, URL_A);

  let execCalled = false;
  const area = { value: "", style: {}, setAttribute() {}, select() {}, remove() {} };
  const docStub = {
    createElement: () => area,
    body: { appendChild() {} },
    execCommand: () => { execCalled = true; return true; },
  };
  const sbFall = loadHelpers(memoryStorage(), {
    clipboard: { writeText: async () => { throw new Error("denied"); } },
  }, docStub);
  const okFall = await vm.runInContext(`copyText(${JSON.stringify(URL_A)})`, sbFall);
  assert.equal(okFall, true);
  assert.equal(execCalled, true);
  assert.equal(area.value, URL_A);

  const sbNoClip = loadHelpers(memoryStorage(), {}, docStub);
  execCalled = false;
  const okNoClip = await vm.runInContext(`copyText(${JSON.stringify(URL_A)})`, sbNoClip);
  assert.equal(okNoClip, true);
  assert.equal(execCalled, true);
});

test("列表按钮只在有链接的记录上出现，且 data-share 带记录 id", () => {
  // 抽取 openHistory 里真实的三元表达式，分别以有/无链接跑它。
  const marker = `(shareLinkFor(r) ? '<button type="button" class="btn-mini" data-share="'`;
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, "hist-share button missing in openHistory");
  const end = src.indexOf(` : "")`, start);
  assert.notEqual(end, -1, "hist-share ternary not closed as expected");
  const expr = src.slice(start, end + 6);
  const sandbox = { r: { id: "h9" }, fmtTime: () => "2026-11-27 14:46" };
  vm.createContext(sandbox);
  sandbox.shareLinkFor = () => URL_A;
  const withLink = vm.runInContext(expr, sandbox);
  assert.match(withLink, /data-share="h9"/);
  assert.match(withLink, /分享结果/);
  sandbox.shareLinkFor = () => null;
  assert.equal(vm.runInContext(expr, sandbox), "");
});

test("copyShareLink 按记录 id 现查链接再复制，按钮文案变「链接已复制」；无链接时重渲染列表", async () => {
  const sb0 = loadHelpers(memoryStorage());
  const rec = { id: "h1", nick: "小林", answers: makeAnswers(sb0, 0) };
  const key = vm.runInContext(`hollandShareKey(${JSON.stringify(rec)})`, sb0);

  let captured = null;
  const seed = {
    ...seedLinks({ [key]: { reportId: "rpt_AAA", reportUrl: URL_A, status: "active" } }),
    [HIST_KEY]: JSON.stringify([rec]),
  };
  const sb = loadHelpers(memoryStorage(seed), {
    clipboard: { writeText: async (t) => { captured = t; } },
  });
  const btn = { textContent: "分享结果", isConnected: true, getAttribute: () => "h1" };
  sb.btn = btn;
  await vm.runInContext(`copyShareLink(btn)`, sb);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(captured, URL_A);
  assert.equal(btn.textContent, "链接已复制");
  assert.equal(vm.runInContext(`openHistoryCalls`, sb), 0);

  // 同一条记录链接失效后：不复制，重新渲染历史列表。
  const sbDead = loadHelpers(memoryStorage({ [HIST_KEY]: JSON.stringify([rec]) }), {
    clipboard: { writeText: async (t) => { captured = t; } },
  });
  captured = null;
  const btn2 = { textContent: "分享结果", isConnected: true, getAttribute: () => "h1" };
  sbDead.btn = btn2;
  await vm.runInContext(`copyShareLink(btn)`, sbDead);
  assert.equal(captured, null);
  assert.equal(vm.runInContext(`openHistoryCalls`, sbDead), 1);
});
