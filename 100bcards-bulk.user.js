// ==UserScript==
// @name         1000亿分之一 · 批量开包
// @namespace    https://100bcards.com/
// @version      1.3.2
// @author       jimmyzzt
// @description  十连、自动开包、批次预览与三槽存档管理。
// @match        https://100bcards.com/*
// @match        https://www.100bcards.com/*
// @run-at       document-start
// @sandbox      raw
// @noframes
// @grant        none
// ==/UserScript==

(async () => {
  'use strict';

  const localCopy = document.currentScript?.hasAttribute('data-local-cards');
  const motionQuery = '(prefers-reduced-motion: reduce)';
  const nativeMatchMedia = window.matchMedia.bind(window);
  const preference = nativeMatchMedia(motionQuery);
  let quietOpening = false;
  let quietRewards = false;
  window.matchMedia = query => {
    const media = nativeMatchMedia(query);
    if (query === motionQuery) {
      Object.defineProperty(media,'matches',{get:()=>quietOpening||quietRewards||preference.matches});
    }
    return media;
  };

  const gameSaveKey = 'human-archive-pixel-2';
  const selectedSlotKey = '100bcards-bulk:active-slot';
  const slots = [1,2,3];
  const slotKey = slot => slot === 1 ? gameSaveKey : '100bcards-bulk:slot-'+slot;
  const nativeGet = Storage.prototype.getItem;
  const nativeSet = Storage.prototype.setItem;
  const nativeRemove = Storage.prototype.removeItem;
  let storage;
  let activeSlot = 1;
  let reloading = false;
  try {
    storage = window.localStorage;
    const savedSlot = Number(nativeGet.call(storage,selectedSlotKey));
    if (slots.includes(savedSlot)) activeSlot = savedSlot;

    // Bind this page to the slot it loaded. Another tab's selection does not retarget its writes.
    const activeKey = slotKey(activeSlot);
    function targetKey(store,key) {
      return store === storage && key === gameSaveKey ? activeKey : key;
    }
    Storage.prototype.getItem = function getItem(key) {
      return nativeGet.call(this,targetKey(this,key));
    };
    Storage.prototype.setItem = function setItem(key,value) {
      if (reloading && this === storage && key === gameSaveKey) return;
      return nativeSet.call(this,targetKey(this,key),value);
    };
    Storage.prototype.removeItem = function removeItem(key) {
      return nativeRemove.call(this,targetKey(this,key));
    };
  } catch {
    storage = undefined;
  }

  if (document.readyState === 'loading') {
    await new Promise(resolve => {
      const finish = () => {
        observer.disconnect();
        document.removeEventListener('DOMContentLoaded',finish);
        resolve();
      };
      const ready = () => {
        const state = document.body?.dataset;
        if (state?.screen && document.getElementById('binderList') && (!localCopy || state.bulkReady)) finish();
      };
      const observer = new MutationObserver(ready);
      observer.observe(document,{subtree:true,childList:true,attributeFilter:['data-screen','data-bulk-ready']});
      document.addEventListener('DOMContentLoaded',finish,{once:true});
      ready();
    });
  }

  const get = id => document.getElementById(id);
  const sleep = ms => new Promise(resolve => setTimeout(resolve,ms));
  let settlingSave = false;
  let runningBatch;
  const home = get('homeView');
  if (!home || document.querySelector('cards-batch-results')) return;

  const grades = ['N', 'R', 'SR', 'SSR', 'UR'];
  const zh = document.documentElement.lang.startsWith('zh');
  const label = (chinese, english) => zh ? chinese : english;
  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  const button = text => {
    const node = element('button', text, 'claim');
    node.type = 'button';
    return node;
  };
  const readSave = () => {
    try { return JSON.parse(nativeGet.call(storage,slotKey(activeSlot))); }
    catch { return null; }
  };
  const localControls = get('bulkOpen');
  const actions = localControls?.querySelector('.bulk-actions') ?? element('div', '', 'cards-batch-actions');
  const autoHistoryButton = button(label('查看本次自动开包', 'View auto-open results'));
  autoHistoryButton.hidden = true;
  const saveButton = button(label('存档','Saves'));
  saveButton.id = 'cards-save-button';
  saveButton.setAttribute('aria-haspopup','dialog');
  const rewardButton = button('');
  rewardButton.id = 'cards-auto-rewards';
  const rewardsKey = '100bcards-bulk:auto-rewards';
  let autoRewards = false;
  try {autoRewards = nativeGet.call(storage,rewardsKey) === '1';} catch {}
  let rewardPass;
  let autoSession = false;
  let stopSession;
  const floatingStop = button(label('自动开包：开 · 点击关闭','Auto-open: On · Turn off'));
  floatingStop.classList.add('cards-floating-stop');
  floatingStop.setAttribute('aria-pressed','true');
  floatingStop.hidden = true;
  floatingStop.addEventListener('click',()=>requestAutoStop());
  window.addEventListener('pointerup',event=>{
    if (event.target !== floatingStop || !document.body.classList.contains('chest-collecting')) return;
    event.preventDefault();
    event.stopPropagation();
    requestAutoStop();
  },true);
  document.body.append(floatingStop);
  document.head.append(element('style',`
    .cards-floating-stop{position:fixed;top:max(12px,env(safe-area-inset-top));right:12px;z-index:2147483647;
      width:auto;padding:0 12px;letter-spacing:normal;text-indent:0}
    .cards-floating-stop[hidden]{display:none!important}
    body:has(.cards-batch-results[open]) .cards-floating-stop{visibility:hidden}
  `));
  function requestAutoStop(){
    if (stopPreview) stopPreview();
    else stopSession?.();
  }
  function paintRewards(){
    rewardButton.textContent = autoRewards ? label('自动领奖：开','Auto-claim: On') : label('自动领奖：关','Auto-claim: Off');
    rewardButton.setAttribute('aria-pressed',String(autoRewards));
  }
  rewardButton.addEventListener('click',()=>{
    autoRewards = !autoRewards;
    try {nativeSet.call(storage,rewardsKey,autoRewards?'1':'0');} catch {}
    paintRewards();
    if (autoRewards) collectRewards();
  });
  paintRewards();
  setInterval(()=>{if (autoRewards) collectRewards();},12000);
  document.addEventListener('visibilitychange',()=>{if (!document.hidden && autoRewards) collectRewards();});

  const host = element('cards-batch-results');
  const binder = get('binderList');
  const results = element('dialog', '', 'cards-batch-results');
  results.setAttribute('aria-labelledby', 'batch-title');
  document.head.append(element('style', `
    .cards-batch-results{--accent:#a9b5cb;--light:#eff4ff;--glow:#a9b5cb33;--panel-height:min(86dvh,780px);
      box-sizing:border-box;margin:auto;inset:0;width:min(760px,calc(100% - 24px));max-height:none;
      padding:0;border:0;background:transparent;box-shadow:none;overflow:visible;
      color:#f9f5ff;font:14px/1.45 system-ui,sans-serif}
    .cards-batch-results[open]{animation:cards-preview-in .2s ease-out both}
    @keyframes cards-preview-in{from{opacity:0}to{opacity:1}}
    .cards-batch-results[data-auto="true"]{--panel-height:min(86dvh,780px,calc(100dvh - 78px))}
    .cards-batch-results .preview-panel{position:relative;isolation:isolate;border:1px solid var(--accent);border-radius:24px;
      background:#171421;box-shadow:0 20px 70px #080611bb;overflow:hidden}
    .cards-batch-results::backdrop{background:#0b0816ad;backdrop-filter:blur(5px)}
    .cards-batch-results[data-grade="R"],.cards-batch-results [data-grade="R"]{--accent:#75b9ff;--light:#d7eeff;--glow:#4597ff55}
    .cards-batch-results[data-grade="SR"],.cards-batch-results [data-grade="SR"]{--accent:#b592ff;--light:#ebddff;--glow:#a46bff65}
    .cards-batch-results[data-grade="SSR"],.cards-batch-results [data-grade="SSR"]{--accent:#ffcb6c;--light:#fff0c1;--glow:#ffa33472}
    .cards-batch-results[data-grade="UR"],.cards-batch-results [data-grade="UR"]{--accent:#f6afff;--light:#ffe4fa;--glow:#ed72ff75}
    .cards-batch-results .scene{position:absolute;inset:0;pointer-events:none;overflow:hidden;background:radial-gradient(ellipse at 50% 14%,var(--glow),transparent 65%)}
    .cards-batch-results .scene::before{content:"";position:absolute;inset:-55%;background:conic-gradient(from 25deg,transparent 5%,var(--glow) 12%,transparent 24%,var(--glow) 40%,transparent 68%,var(--glow) 80%,transparent);animation:batch-rays 3.5s ease-out both}
    .cards-batch-results[data-grade="N"] .scene::before{display:none}
    .cards-batch-results[data-grade="R"] .scene::before{inset:0;background:radial-gradient(ellipse at center,transparent 35%,#75b9ff64 38%,transparent 42%);animation:batch-ripple 1.8s ease-out both}
    .cards-batch-results[data-grade="SR"] .scene::before{background:radial-gradient(ellipse at 38% 38%,#b592ff75,transparent 42%),radial-gradient(ellipse at 70% 55%,#7d48e96b,transparent 42%)}
    .cards-batch-results[data-grade="SSR"] .scene i{border-radius:0;clip-path:polygon(50% 0,62% 39%,100% 50%,62% 62%,50% 100%,38% 62%,0 50%,38% 39%)}
    .cards-batch-results[data-grade="UR"] .scene::before{background:conic-gradient(#ff77b56b,#ffb46763,#d4e78258,#5ceac66b,#6c9aff72,#a675fd77,#ff77b56b)}
    .cards-batch-results .scene i{position:absolute;left:var(--x);top:var(--y);width:var(--size);height:var(--size);border-radius:50%;
      background:var(--particle,var(--light));box-shadow:0 0 12px var(--particle,var(--accent));animation:batch-spark 2.8s var(--delay) ease-out both}
    @keyframes batch-ripple{from{opacity:0;transform:scale(.3)}33%{opacity:1}to{opacity:.12;transform:scale(1.7)}}
    @keyframes batch-rays{from{opacity:0;transform:rotate(-30deg) scale(.72)}45%{opacity:1}to{opacity:.45;transform:rotate(38deg) scale(1.15)}}
    @keyframes batch-spark{from{opacity:0;transform:translateY(25px) scale(.25)}25%{opacity:.95}to{opacity:0;transform:translateY(-95px) scale(1.35)}}
    .cards-batch-results .content{position:relative;max-height:var(--panel-height);overflow:auto;overscroll-behavior:contain;
      scrollbar-width:thin;scrollbar-color:#b4a5c380 transparent}
    .cards-batch-results .content::-webkit-scrollbar{width:7px;background:transparent}
    .cards-batch-results .content::-webkit-scrollbar-track,.cards-batch-results .content::-webkit-scrollbar-corner{background:transparent}
    .cards-batch-results .content::-webkit-scrollbar-thumb{background:#b4a5c380;border-radius:8px}
    .cards-batch-results header{position:sticky;z-index:1;top:0;padding:16px 21px 12px;background:#1a1524f0;border-bottom:1px solid #fff2}
    .cards-batch-results h2{margin:0 38px 4px 0;font-size:22px;letter-spacing:.03em}
    .cards-batch-results .summary{margin:0;color:#e4ddf0}
    .cards-batch-results .counts{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
    .cards-batch-results .badge{display:inline-flex;align-items:center;width:max-content;padding:1px 7px;border-radius:20px;
      color:var(--light);border:1px solid var(--accent);background:#12101fcc;font-size:11px;font-weight:750}
    .cards-batch-results .close,.cards-batch-results .stop-auto{padding:6px 12px;border:1px solid #fff4;border-radius:16px;color:white;background:#ffffff16;font:600 12px system-ui,sans-serif;cursor:pointer}
    .cards-batch-results .close{position:absolute;top:11px;right:13px;width:34px;height:34px;padding:0;font:24px/1 system-ui,sans-serif}
    .cards-batch-results .stop-auto{display:block;min-height:40px;margin:12px auto 0;padding-inline:22px;
      background:#2a223d;color:#fff4d8;font-size:14px;box-shadow:0 8px 20px #08061175}
    .cards-batch-results .stop-auto[hidden]{display:none}
    .cards-batch-results .opening-cover{position:absolute;inset:0;display:grid;place-items:center;pointer-events:none}
    .cards-batch-results .opening-cover[hidden]{display:none}
    .cards-batch-results[data-opening="true"] .content{visibility:hidden}
    .cards-batch-results .opening-pack{position:relative;width:min(34vw,150px);aspect-ratio:3/4;display:grid;place-items:center;
      isolation:isolate;color:#252034;text-shadow:0 1px 0 #fff8;font-weight:850;font-size:clamp(23px,6vw,41px);
      animation:batch-pack-open .68s ease-out both}
    .cards-batch-results .opening-pack::before,.cards-batch-results .opening-pack::after{
      content:"";position:absolute;inset:0;z-index:-1;border:2px solid var(--light);border-radius:8px;
      background:linear-gradient(145deg,var(--light),var(--accent) 45%,#35324d 100%);box-shadow:0 0 42px var(--glow)}
    .cards-batch-results .opening-pack::before{clip-path:polygon(0 16%,100% 16%,100% 100%,0 100%)}
    .cards-batch-results .opening-pack::after{clip-path:polygon(0 0,100% 0,100% 17%,0 17%);animation:batch-pack-tear .68s ease-out both}
    .cards-batch-results[data-grade="UR"] .opening-pack::before,.cards-batch-results[data-grade="UR"] .opening-pack::after{
      background:linear-gradient(145deg,#ffe4fa,#ffc594,#83ead8,#a589ff)}
    @keyframes batch-pack-open{0%{opacity:0;transform:scale(.7) rotate(-8deg)}
      30%{opacity:1;transform:scale(1.02) rotate(-3deg)}52%{transform:scale(1.09) rotate(2deg)}
      72%{opacity:1}100%{opacity:0;transform:scale(1.4) translateY(-10px)}}
    @keyframes batch-pack-tear{0%,43%{transform:none;opacity:1}100%{transform:translate(40px,-52px) rotate(26deg);opacity:0}}
    .cards-batch-results .grid{margin:0;padding:14px 18px 20px;list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(150px,100%),1fr));gap:12px}
    @media(max-width:600px){.cards-batch-results .grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;padding:12px}}
    @media(prefers-reduced-motion:reduce){.cards-batch-results .scene::before{animation:none;opacity:.35}.cards-batch-results .scene i{display:none}}
  `));
  host.append(results);
  document.body.append(host);
  mountSaves();

  async function settleGameWork(){
    settlingSave = true;
    document.dispatchEvent(new Event('100bcards:settle-save'));
    if (runningBatch) {
      const batch = runningBatch;
      batch.stop();
      finishPreview?.();
      await batch.done;
    }
    const pouch = get('pouch');
    const result = get('resultView');
    const next = get('againButton');
    const controls = next.closest('.cta-row');
    const stage = get('cardStage');
    await waitFor(()=>!pouch.hasAttribute('aria-busy'));
    while (!result.hidden && !controls.hidden) {
      await waitFor(()=>!controls.classList.contains('waiting')&&!stage.classList.contains('advancing'));
      const card = get('personCard').firstElementChild;
      next.click();
      await waitFor(()=>result.hidden||get('personCard').firstElementChild!==card);
    }
  }

  function mountSaves(){
    const manager = element('dialog', '', 'cards-save-manager');
    manager.setAttribute('aria-labelledby','cards-save-title');
    const heading = element('h2',label('存档管理','Save management'));
    heading.id = 'cards-save-title';
    const close = element('button','×','save-close');
    close.type = 'button';
    close.setAttribute('aria-label',label('关闭存档管理','Close save management'));
    close.addEventListener('click',()=>{if (!settlingSave) manager.close();});
    manager.addEventListener('cancel',event=>{if (settlingSave) event.preventDefault();});
    const description = element('p',label(
      '三个存档槽各自自动保存。切换槽位会重新载入游戏。',
      'Each of the three slots saves separately. Switching slots reloads the game.'
    ),'save-description');
    const list = element('div','','save-slots');
    const feedback = element('p','','save-feedback');
    feedback.setAttribute('role','status');
    const file = element('input');
    file.type = 'file';
    file.accept = '.json,application/json';
    file.hidden = true;
    manager.append(heading,close,description,list,feedback,file);
    document.head.append(element('style',`
      .cards-save-manager{inset:0;margin:auto;width:min(490px,calc(100% - 24px));padding:20px;max-height:88dvh}
      .cards-save-manager h2{margin:0 40px 5px 0}
      .cards-save-manager .save-close{position:absolute;top:15px;right:16px;width:32px;height:32px;border-radius:50%;
        border:1px solid #221b253b;background:#ffffffa8;color:var(--ink);font:23px/1 system-ui,sans-serif}
      .cards-save-manager .save-description,.cards-save-manager .save-feedback{font-size:13px;color:var(--dim);margin:0 0 14px}
      .cards-save-manager .save-feedback{margin:10px 0 0}
      .cards-save-manager .save-feedback:empty{display:none}
      .cards-save-manager .save-slots{display:grid;gap:8px}
      .cards-save-manager .save-slot{display:flex;flex-direction:column;align-items:flex-start;gap:8px;padding:12px;
        border:1px solid #221b2524;border-radius:13px;background:#ffffff65}
      .cards-save-manager .save-slot[data-active="true"]{border-color:#9f773d;background:#f6ebd8}
      .cards-save-manager .save-slot small{display:block;color:var(--dim);margin-top:3px}
      .cards-save-manager .save-slot-actions{display:flex;flex-wrap:wrap;gap:6px}
      .cards-save-manager .claim{width:auto;padding:0 10px;letter-spacing:normal;text-indent:0}
      .cards-save-manager .claim:disabled{opacity:.42}
    `));
    document.body.append(manager);

    let importSlot;
    let importing = false;
    const loadSlot = slot => nativeGet.call(storage,slotKey(slot));
    const validSave = data => data && typeof data === 'object' &&
      Array.isArray(data.keys) && data.keys.every(key => typeof key === 'string' && /^\d{1,12}:\d{1,4}$/.test(key)) &&
      Number.isSafeInteger(data.draws) && data.draws >= 0 &&
      (data.favorites === undefined || Array.isArray(data.favorites)) &&
      (data.packs === undefined || (data.packs && typeof data.packs === 'object' && !Array.isArray(data.packs)));
    const storageError = () => label('无法写入存档。请检查浏览器存储权限和剩余空间。','Could not save. Check browser storage permissions and available space.');

    async function prepareReload(){
      feedback.textContent = label('正在结算当前开包，完成后会重新载入。','Finishing the current opening before reloading.');
      const settled = settleGameWork();
      renderSlots();
      try {
        await settled;
        return true;
      } catch {
        settlingSave = false;
        feedback.textContent = label('当前开包尚未完成，请稍后再切换。','The current opening has not finished. Try again shortly.');
        renderSlots();
        return false;
      }
    }
    async function switchSlot(slot){
      if (slot === activeSlot || importing || settlingSave || reloading) return;
      if (!(await prepareReload())) return;
      try {
        nativeSet.call(storage,selectedSlotKey,String(slot));
        reloading = true;
        location.reload();
      } catch {
        reloading = settlingSave = false;
        feedback.textContent = storageError();
        renderSlots();
      }
    }
    function exportSlot(slot){
      const raw = loadSlot(slot);
      if (!raw) return;
      const link = element('a');
      link.href = URL.createObjectURL(new Blob([raw],{type:'application/json'}));
      link.download = '100bcards-slot-'+slot+'-'+new Date().toISOString().slice(0,10)+'.json';
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(()=>URL.revokeObjectURL(link.href),1000);
    }
    function renderSlots(){
      list.replaceChildren();
      for (const slot of slots) {
        const raw = storage && loadSlot(slot);
        let saved;
        try { saved = JSON.parse(raw); } catch { saved = null; }
        const current = slot === activeSlot;
        const row = element('section','','save-slot');
        row.dataset.slot = String(slot);
        row.dataset.active = String(current);
        const info = element('div');
        const title = element('strong',label('存档 '+slot+(current?' · 当前使用':''),'Slot '+slot+(current?' · Active':'')));
        const summary = saved ? label(
          `${saved.level?.lv??1} 级 · ${saved.keys?.length??0} 张卡 · 已开 ${saved.draws??0} 包`,
          `Level ${saved.level?.lv??1} · ${saved.keys?.length??0} cards · ${saved.draws??0} packs opened`
        ) : raw ? label('无法读取存档','Unreadable save') : label('空槽位','Empty slot');
        info.append(title,element('small',summary));
        const tools = element('div','','save-slot-actions');
        const useSlot = button(current?label('使用中','Active'):label('切换','Switch'));
        const download = button(label('导出','Export'));
        const upload = button(label('导入','Import'));
        useSlot.disabled = current || !storage || importing || settlingSave;
        download.disabled = !raw || importing || settlingSave;
        upload.disabled = !storage || importing || settlingSave;
        useSlot.addEventListener('click',()=>switchSlot(slot));
        download.addEventListener('click',()=>{
          try {exportSlot(slot);}
          catch {feedback.textContent=label('无法读取这个存档。','Could not read this save.');}
        });
        upload.addEventListener('click',()=>{
          importSlot = slot;
          file.value = '';
          file.click();
        });
        tools.append(useSlot,download,upload);
        row.append(info,tools);
        list.append(row);
      }
    }

    file.addEventListener('change',async ()=>{
      const source = file.files[0];
      if (!source || importing || !slots.includes(importSlot)) return;
      const slot = importSlot;
      importing = true;
      feedback.textContent = '';
      renderSlots();
      try {
        let data;
        try {
          data = JSON.parse((await source.text()).replace(/^\uFEFF/,''));
        } catch {
          feedback.textContent = label('无法读取此 JSON 文件。','Could not read this JSON file.');
          return;
        }
        if (!validSave(data)) {
          feedback.textContent = label('这个文件不是有效的游戏存档。','This file is not a valid game save.');
          return;
        }
        if (loadSlot(slot) !== null && !window.confirm(label(
          `要覆盖存档 ${slot} 吗？这个槽原有的进度会被替换。`,
          `Replace slot ${slot}? Its current progress will be overwritten.`
        ))) return;
        if (slot === activeSlot && !(await prepareReload())) return;
        nativeSet.call(storage,slotKey(slot),JSON.stringify(data));
        if (slot === activeSlot) {
          reloading = true;
          location.reload();
        } else {
          feedback.textContent = label(`已导入存档 ${slot}。`,`Imported to slot ${slot}.`);
        }
      } catch {
        reloading = settlingSave = false;
        feedback.textContent = storageError();
      } finally {
        importing = false;
        if (!reloading) renderSlots();
      }
    });
    saveButton.addEventListener('click',()=>{
      if (manager.open || settlingSave) return;
      feedback.textContent = storage ? '' : storageError();
      renderSlots();
      manager.showModal();
      close.focus({preventScroll:true});
    });
  }

  const close = element('button', '×', 'close');
  const stopAuto = element('button', label('停止自动开包', 'Stop auto-opening'), 'stop-auto');
  stopAuto.type = 'button';
  stopAuto.addEventListener('click',requestAutoStop);
  close.type = 'button';
  close.setAttribute('aria-label', label('关闭结果', 'Close results'));
  close.addEventListener('click', () => results.close());
  let autoBatch;
  let displayedBatch;
  let detailBatch;
  function startAutoResults() {
    autoSession = true;
    floatingStop.hidden = false;
    autoBatch = {opened:0,cards:[]};
    autoHistoryButton.hidden = true;
  }
  function finishAutoResults() {
    autoSession = false;
    floatingStop.hidden = true;
    autoHistoryButton.hidden = !autoBatch?.cards.length;
  }
  let portraitObserver;
  let finishPreview;
  let stopPreview;
  let viewingDetail = false;

  function showResults(batch, automatic=false, animateOpening=false) {
    displayedBatch = batch;
    const {opened,cards} = batch;
    portraitObserver?.disconnect();
    // Rare cards share a palette with the background only when they are the highest in this batch.
    const counts = Object.fromEntries(grades.map(grade => [grade, 0]));
    for (const card of cards) counts[card.grade]++;
    const highest = grades.findLast(grade => counts[grade]);
    results.dataset.grade = highest;
    const scene = element('div', '', 'scene');
    scene.setAttribute('aria-hidden', 'true');
    const particles = [5, 10, 16, 24, 32][grades.indexOf(highest)];
    for (let i = 0; i < particles; i++) {
      const spark = element('i');
      spark.style.cssText = '--x:'+(i*37%99)+'%;--y:'+(24+i*53%72)+'%;--size:'+(2+i%4)+'px;--delay:'+(i%7)*0.13+'s';
      if (highest === 'UR') spark.style.setProperty('--particle', 'hsl('+(i*47%360)+' 95% 78%)');
      scene.append(spark);
    }
    const content = element('div', '', 'content');
    const header = element('header');
    const heading = element('h2', label('开包结果', 'Pack results'));
    heading.id = 'batch-title';
    const summary = element('p', label(
      `已开 ${opened} 包 · 获得 ${cards.length} 张卡 · 最高稀有度 ${highest}`,
      `${opened} packs · ${cards.length} cards · Highest rarity: ${highest}`
    ), 'summary');
    const badges = element('div', '', 'counts');
    for (const grade of grades.filter(grade => counts[grade]).reverse()) {
      const badge = element('span', grade+' × '+counts[grade], 'badge');
      badge.dataset.grade = grade;
      badges.append(badge);
    }
    results.dataset.auto = String(automatic);
    stopAuto.hidden = !automatic;
    header.append(heading, summary, badges, close);
    const grid = element('div', '', 'grid binder-list');
    const drawers = new Map();
    portraitObserver = new IntersectionObserver((entries, observer) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const {target} = entry;
        observer.unobserve(target);
        drawers.get(target)(target);
        drawers.delete(target);
      }
    }, {root:content, rootMargin:'120px'});
    const sortedCards = cards.slice().sort((a,b) => grades.indexOf(b.grade) - grades.indexOf(a.grade));
    for (const card of sortedCards) {
      if (!card.makeTile) continue;
      const tile = card.makeTile();
      const canvas = tile.querySelector('canvas');
      const favorite = tile.querySelector('[data-favorite]');
      updateFavorite(favorite, !!readSave()?.favorites?.includes(card.key));
      if (canvas && card.drawPortrait) {
        drawers.set(canvas, card.drawPortrait);
        portraitObserver.observe(canvas);
      }
      grid.append(tile);
    }
    content.append(header, grid);
    const panel = element('section','','preview-panel');
    panel.append(scene,content);
    results.replaceChildren(panel,stopAuto);
    const playOpening = animateOpening && !preference.matches;
    results.dataset.opening = String(playOpening);
    if (!results.open) results.showModal();
    if (!playOpening) {
      (stopAuto.hidden ? close : stopAuto).focus({preventScroll:true});
      return;
    }
    const cover = element('div','','opening-cover');
    cover.setAttribute('aria-hidden','true');
    const pack = element('div',highest,'opening-pack');
    cover.append(pack);
    panel.append(cover);
    return new Promise(resolve => {
      const done = () => {
        clearTimeout(timeout);
        pack.removeEventListener('animationend',onAnimationEnd);
        results.removeEventListener('close',onClose);
        cover.remove();
        if (results.open) {
          results.dataset.opening = 'false';
          (stopAuto.hidden ? close : stopAuto).focus({preventScroll:true});
        }
        resolve();
      };
      const onAnimationEnd = event => {
        if (event.animationName === 'batch-pack-open') done();
      };
      const onClose = () => {
        if (!results.open) done();
      };
      const timeout = setTimeout(done,850);
      pack.addEventListener('animationend',onAnimationEnd);
      results.addEventListener('close',onClose);
    });
  }
  function updateFavorite(button, active) {
    const title = active ? label('取消收藏','Remove favorite') : label('收藏档案','Add to favorites');
    button.setAttribute('aria-pressed', String(active));
    button.setAttribute('aria-label', title);
    button.title = title;
  }
  function binderAction(attribute, key) {
    const proxy = element('button');
    proxy.type = 'button';
    proxy.hidden = true;
    proxy.dataset[attribute] = key;
    binder.append(proxy);
    try {proxy.click();}
    finally {proxy.remove();}
  }
  results.addEventListener('click', event => {
    const tile = event.target.closest('.binder-card');
    if (!tile) {
      if (event.target !== stopAuto) results.close();
      return;
    }
    const favorite = event.target.closest('[data-favorite]');
    if (favorite) {
      const key = favorite.dataset.favorite;
      binderAction('favorite', key);
      const active = !!readSave()?.favorites?.includes(key);
      results.querySelectorAll('[data-favorite]').forEach(button => {
        if (button.dataset.favorite === key) updateFavorite(button, active);
      });
      return;
    }
    const key = tile.querySelector('[data-person]').dataset.person;
    stopPreview?.();
    results.close();
    viewingDetail = true;
    detailBatch = displayedBatch;
    binderAction('person', key);
  });
  get('resultBack').addEventListener('click', event => {
    if (!viewingDetail) return;
    event.stopImmediatePropagation();
    viewingDetail = false;
    get('homeButton').click();
    showResults(detailBatch);
  }, true);
  new MutationObserver(() => {
    if (get('resultView').hidden) viewingDetail = false;
  }).observe(get('resultView'), {attributeFilter:['hidden']});
  results.addEventListener('cancel', event => {
    if (!stopPreview) return;
    event.preventDefault();
    stopPreview();
  });
  results.addEventListener('close', () => {
    if (results.open) return;
    portraitObserver?.disconnect();
    results.replaceChildren();
  });
  async function publishBatch(batch, show, turnOffAuto, partOfAuto=false) {
    if (!batch.cards.length) return;
    if (partOfAuto && autoBatch) {
      autoBatch.opened += batch.opened;
      for (const card of batch.cards) autoBatch.cards.push(card);
    }
    if (!show || settlingSave) return;
    let stopped = false;
    if (turnOffAuto) stopPreview = () => {
      stopped = true;
      turnOffAuto();
      finishPreview?.();
      stopPreview = undefined;
      stopAuto.hidden = true;
      results.dataset.auto = 'false';
      close.focus({preventScroll:true});
    };
    await showResults(batch, !!turnOffAuto, true);
    if (!turnOffAuto || stopped || !results.open || document.hidden) {
      stopPreview = undefined;
      return;
    }
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        finishPreview();
        results.close();
      }, 1000);
      finishPreview = () => {
        clearTimeout(timer);
        finishPreview = stopPreview = undefined;
        resolve();
      };
    });
  }
  autoHistoryButton.addEventListener('click', () => showResults(autoBatch));

  function collectRewards(betweenBatches=false){
    if (rewardPass) return rewardPass;
    const market = get('marketView');
    const marketButton = get('marketButton');
    const chest = get('levelChest');
    const onMarket = market && !market.hidden;
    if (!autoRewards || settlingSave || document.hidden || results.open || get('dialog')?.open ||
        get('pouch')?.hasAttribute('aria-busy') || (!onMarket && home.hidden) ||
        (!betweenBatches && (runningBatch || localControls?.getAttribute('aria-busy') === 'true'))) return;

    async function claim(){
      if (betweenBatches && !get('levelDialog')?.hidden) get('levelDialogOk')?.click();
      if (!get('levelDialog')?.hidden) return;
      const badge = marketButton?.querySelector('.entry-badge');
      if (onMarket || (!marketButton?.hidden && badge && !badge.hidden)) {
        if (!onMarket) {
          if (localControls) document.dispatchEvent(new Event('100bcards:prepare-market'));
          else marketButton.click();
        }
        try {
          if (onMarket || localControls || (market && !market.hidden)) {
            for (const offer of market.querySelectorAll('button:is([data-base],[data-free],[data-claim]):not(:disabled)')) {
              if (!autoRewards) break;
              offer.click();
            }
          }
        } finally {
          if (!onMarket && !localControls && market && !market.hidden) get('homeButton').click();
          if (!onMarket && localControls) document.dispatchEvent(new Event('100bcards:refresh-packs'));
        }
      }
      if (!autoRewards || home.hidden || !chest?.classList.contains('has') || chest.hasAttribute('aria-busy')) return;
      quietRewards = true;
      try {
        chest.click();
        while (chest.hasAttribute('aria-busy') && !settlingSave && !document.hidden) await sleep(160);
      } finally {
        quietRewards = false;
      }
    }
    // Yield before claiming so the in-flight task is visible even if every native click is synchronous.
    rewardPass = Promise.resolve().then(claim).catch(error=>console.warn('100bcards auto-claim stopped',error))
      .finally(()=>{rewardPass=undefined;});
    return rewardPass;
  }

  // The local copy uses its native fast path and sends the exact cards it committed.
  if (localControls) {
    actions.append(autoHistoryButton,saveButton,rewardButton);
    stopSession = ()=>document.dispatchEvent(new Event('100bcards:stop-auto'));
    document.addEventListener('100bcards:auto-started',startAutoResults);
    document.addEventListener('100bcards:auto-ended',()=>{
      finishAutoResults();
      queueMicrotask(()=>collectRewards());
    });
    document.addEventListener('100bcards:bulk-results', async event => {
      const {detail} = event;
      await publishBatch(detail, detail.show, detail.automatic && (() => {
        document.dispatchEvent(new Event('100bcards:stop-auto'));
      }), detail.partOfAuto);
      if (detail.automatic && autoSession) {
        await collectRewards(true);
        if (autoSession) document.dispatchEvent(new Event('100bcards:next-batch'));
      } else {
        collectRewards();
      }
    });
    collectRewards();
    return;
  }

  // The installed script uses the current site's normal tear and reveal buttons.
  const tray = get('trayWrap');
  const next = get('againButton');
  const person = get('personCard');
  if (!tray || !next || !person || !get('pouch') || !get('pileCount')) return;

  const controlsStyle = element('style', `
    .cards-batch-actions{display:flex;flex:none;flex-wrap:wrap;justify-content:center;gap:6px;margin:0 0 4px}
    .cards-batch-actions .claim{width:auto;padding:0 12px;letter-spacing:normal;text-indent:0}
    .cards-batch-actions .claim:disabled{opacity:.45}
    .cards-batch-status{margin:0 0 4px;font-size:12px;color:var(--dim);text-align:center}
    body.cards-quiet-open #frame>main{position:relative}
    body.cards-quiet-open #homeView[hidden]{display:flex!important}
    body.cards-quiet-open #frame>main>section:not(#homeView):not([hidden]){position:absolute;inset:0;visibility:hidden;pointer-events:none}
    body.cards-quiet-open :is(#packWrap,#fx,#dim,#flash,#urSplash,#rays,#beat,#levelSplash,#levelDialog,#trophyBanner){
      visibility:hidden!important}
    .cards-standby-packet{display:none;position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);
      width:min(30vw,145px);aspect-ratio:3/4;place-items:center;pointer-events:none;color:#f5e9d8;font-weight:700;
      border:1px solid #bca777;border-radius:12px;background:linear-gradient(145deg,#4b405e,#2c243e 66%,#514367);
      box-shadow:0 14px 28px #23183233}
    .cards-standby-packet::before{content:"";position:absolute;top:14%;width:100%;border-top:1px dashed #d4c1959c}
    body.cards-quiet-open .cards-standby-packet{display:grid}
    .cards-batch-actions [hidden],.cards-batch-status:empty{display:none!important}
  `);
  document.head.append(controlsStyle);
  const ten = button('');
  const auto = button('');
  const status = element('p', '', 'cards-batch-status');
  status.setAttribute('role','status');
  actions.append(ten,auto,rewardButton,autoHistoryButton,saveButton);
  get('stage').append(element('div',label('正在开包','Opening packs'),'cards-standby-packet'));
  stopSession = stopOpening;
  // Keep the stop control accessible from both the home and native reveal views.
  const viewport = home.parentElement;
  viewport.after(actions, status);
  const pouch = get('pouch'), pile = get('pileCount'), result = get('resultView');
  const revealControls = next.closest('.cta-row');
  const cardStage = get('cardStage');
  let active;
  const stock = () => Number(pile.textContent.match(/\d+/)?.[0] ?? 0);
  const currentKey = () => readSave()?.currentPack;
  const namePack = key => /^(past|namesake):/.test(key);
  const trayButton = key => tray.querySelector(`button[data-pack="${CSS.escape(key)}"]`);
  function availableKeys() {
    const save = readSave();
    return [save?.currentPack,...Array.from(tray.querySelectorAll('button[data-pack]'), item => item.dataset.pack)]
      .filter(key => key && save.packs[key] > 0 && !namePack(key))
      .sort((a,b) => Number(a.startsWith('base:'))-Number(b.startsWith('base:')));
  }
  function paintControls() {
    actions.hidden = !active && home.hidden;
    status.hidden = !active && home.hidden;
    if (!active) ten.textContent = stock() > 0 && stock() < 10 ? label('开完剩余', 'Open remaining') : label('开十包', 'Open 10 packs');
    auto.textContent = autoSession ? label('自动开包：开', 'Auto-open: On') : label('自动开包：关', 'Auto-open: Off');
    auto.setAttribute('aria-pressed',String(autoSession));
    ten.disabled = !!active || !stock() || !currentKey() || namePack(currentKey());
    auto.disabled = autoSession ? !!active?.stop : !!active || !availableKeys().length;
    autoHistoryButton.hidden = !!active || !autoBatch?.cards.length;
  }
  const controlObserver = new MutationObserver(paintControls);
  controlObserver.observe(home, {attributeFilter:['hidden']});
  controlObserver.observe(pile, {childList:true, characterData:true, subtree:true});
  controlObserver.observe(tray, {childList:true, subtree:true, attributeFilter:['data-pack']});
  controlObserver.observe(get('stage'), {attributeFilter:['class']});
  paintControls();

  async function waitFor(test) {
    const deadline = performance.now() + 22000;
    while (performance.now() < deadline) {
      if (test()) return;
      await sleep(60);
    }
    throw new Error('The game did not advance to the next opening state.');
  }
  function waitForReveal(test){
    if (test()) return Promise.resolve();
    return new Promise((resolve,reject)=>{
      const observer = new MutationObserver(()=>{
        if (!test()) return;
        clearTimeout(timer);
        observer.disconnect();
        resolve();
      });
      const timer = setTimeout(()=>{
        observer.disconnect();
        reject(new Error('The game did not advance to the next card.'));
      },22000);
      for (const node of [home,result,revealControls,cardStage,get('resultProgress')]) {
        observer.observe(node,{attributeFilter:['hidden','class'],childList:true});
      }
    });
  }
  function captureCard(key) {
    const grade = person.querySelector('.name-grade')?.textContent.trim();
    if (!key || !grades.includes(grade)) throw new Error('Card fields are unavailable.');
    return {key,grade};
  }
  function attachBinderTiles(cards) {
    const wanted = new Set(cards.map(card => card.key));
    const templates = new Map();
    const pager = get('binderPager');
    const pageButton = direction => pager.querySelector(`button[data-page="${direction}"]:not(:disabled)`);
    const originalPage = Number(pager.querySelector('b')?.textContent ?? 1);
    const originalTier = get('tierFilter').querySelector('[aria-pressed="true"]');
    const favoritesMode = get('favoritesTab').getAttribute('aria-pressed') === 'true';
    const fromHome = !home.hidden;
    get('binderButton').click();
    try {
      originalTier?.click();
      get('allTab').click();
      while (wanted.size) {
        for (const entry of binder.querySelectorAll('.binder-open[data-person]')) {
          const key = entry.dataset.person;
          if (!wanted.delete(key)) continue;
          const tile = entry.closest('.binder-card');
          const source = tile.querySelector('canvas');
          const portrait = element('canvas');
          portrait.width = source.width;
          portrait.height = source.height;
          portrait.getContext('2d').drawImage(source,0,0);
          const template = tile.cloneNode(true);
          template.style.setProperty('--i','0');
          templates.set(key,{
            makeTile:()=>template.cloneNode(true),
            drawPortrait:canvas=>canvas.getContext('2d').drawImage(portrait,0,0)
          });
        }
        const nextPage = pageButton(1);
        if (!wanted.size || !nextPage) break;
        nextPage.click();
      }
    } finally {
      get(favoritesMode ? 'favoritesTab' : 'allTab').click();
      originalTier?.click();
      for (let page=1; page<originalPage; page++) pageButton(1)?.click();
      if (fromHome) get('homeButton').click();
    }
    for (const card of cards) Object.assign(card,templates.get(card.key));
  }
  function progress() {
    const indicator = get('resultProgress');
    const match = !indicator?.hidden && indicator?.textContent.match(/(\d+)\s*\/\s*(\d+)/);
    return match ? match.slice(1).map(Number) : [1, 1];
  }
  function paintProgress(run) {
    status.textContent = label(
      `已开 ${run.opened} 包 · 已展示 ${run.cards.length} 张卡${run.stop ? ' · 本包结束后停止' : ''}`,
      `${run.opened} packs · ${run.cards.length} cards revealed${run.stop ? ' · Stopping after this pack' : ''}`
    );
  }
  async function selectPack(key) {
    if (currentKey() === key) return;
    const target = trayButton(key);
    if (!target || home.hidden || get('dialog')?.open) throw new Error('The next pack is unavailable.');
    target.click();
    await waitFor(() => currentKey() === key && !get('stage').classList.contains('swapping'));
  }
  function stopOpening() {
    if (!active) return;
    active.stop = true;
    paintControls();
    paintProgress(active);
  }
  function setQuietOpening(on) {
    quietOpening = on;
    document.body.classList.toggle('cards-quiet-open',on);
  }
  async function openBatch(run, key) {
    await selectPack(key);
    const limit = Math.min(10,stock());
    while (!run.stop && run.opened < limit && !home.hidden && currentKey() === key && stock()) {
      if (document.hidden || get('dialog')?.open) return;
      // The game's upgrade notice can appear between native reveals.
      if (!get('levelDialog')?.hidden) get('levelDialogOk')?.click();
      pouch.click();
      const pending = readSave()?.pending;
      const keys = [...(pending?.cards ?? []),...(pending?.rest ?? []).map(card => card.key)];
      await waitForReveal(() => !result.hidden && !!get('personName'));
      const [,total] = progress();
      run.opened++;
      for (let index = 1; index <= total; index++) {
        run.cards.push(captureCard(keys[index-1]));
        paintProgress(run);
        await waitForReveal(() => !result.hidden && !revealControls.classList.contains('waiting') && !cardStage.classList.contains('advancing'));
        next.click();
        if (index < total) {
          await waitForReveal(() => !result.hidden && progress()[0] === index + 1);
        } else {
          await waitForReveal(() => !home.hidden);
        }
      }
    }
  }
  async function start(automatic) {
    const key = currentKey();
    if (active || rewardPass || home.hidden || get('dialog')?.open || pouch.hasAttribute('aria-busy') || !get('levelDialog')?.hidden) return;
    const keys = automatic ? availableKeys() : [key].filter(key => key && stock() && !namePack(key));
    if (!keys.length) return;
    const run = {automatic,opened:0,cards:[],stop:false};
    active = run;
    let endBatch;
    const done = new Promise(resolve=>{endBatch=resolve;});
    runningBatch = {stop:stopOpening,done};
    if (automatic) startAutoResults();
    paintControls();
    let interrupted = false;
    try {
      for (const pack of keys) {
        while (!run.stop && !document.hidden && !home.hidden && readSave()?.packs[pack] > 0) {
          run.opened = 0;
          run.cards = [];
          paintProgress(run);
          setQuietOpening(true);
          await openBatch(run,pack);
          if (!run.opened) {run.stop = true;break;}
          attachBinderTiles(run.cards);
          setQuietOpening(false);
          const batch = {opened:run.opened,cards:run.cards};
          run.cards = [];
          const preview = publishBatch(batch, !document.hidden, automatic && !run.stop && stopOpening, automatic);
          await preview;
          if (!automatic) return;
          if (!run.stop) await collectRewards(true);
        }
      }
    } catch (error) {
      interrupted = true;
      setQuietOpening(false);
      if (run.cards.length) {
        if (!home.hidden) attachBinderTiles(run.cards);
        await publishBatch({opened:run.opened,cards:run.cards}, !document.hidden, false, automatic);
      }
      console.warn('100bcards batch opening stopped', error);
    } finally {
      setQuietOpening(false);
      active = null;
      runningBatch = undefined;
      endBatch();
      if (automatic) finishAutoResults();
      paintControls();
      if (interrupted) status.textContent = label('游戏未继续翻牌，已展示本次收到的结果。','The game stopped advancing. Results collected so far are available.');
      else status.textContent = '';
      collectRewards();
    }
  }
  ten.addEventListener('click', () => start(false));
  auto.addEventListener('click', () => autoSession ? requestAutoStop() : start(true));
  collectRewards();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !active) return;
    stopOpening();
    // Stop charging through additional packs while the page is in the background.
    finishPreview?.();
    if (results.open && !stopAuto.hidden) results.close();
  });
})();
