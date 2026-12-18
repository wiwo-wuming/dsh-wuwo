/**
 * @local/dsh-persistent-mode — Client half.
 *
 * A reasoning control lives in the composer's model seat
 * (`conversation.input.model`, registered at a lower priority so it replaces
 * the stock trigger/menu without declaring children of its own):
 *
 *   - clicking the composer model chip opens a white rounded card whose title
 *     is the current reasoning-effort name (blue) or "Persistent" (purple);
 *   - the subtitle is the model name (click it to switch model) or, while
 *     persistent, the quota hint;
 *   - the track is solid blue until max, a blue→purple gradient with drifting
 *     particles at max, and one seamless purple block at ∞. Clicking anywhere
 *     on the track only selects an effort level (Max owns the right end);
 *     ∞ is engaged by clicking the separate ∞ button or by dragging the thumb
 *     past the highest effort and holding there. Drag the ∞ thumb
 *     back onto an effort level or click an effort position to exit. Keyboard
 *     arrows / Home / End only pick effort levels (never ∞).
 *
 * The dock above the composer is only a compact "处理中 <timer>" pill with
 * pause / edit / clear actions revealed on hover.
 *
 * The canvas uses a width-adaptive field of layered, flowing dots. Everything here is plain React (createElement) plus an
 * injected stylesheet; no DSH client package is imported.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-persistent-mode',
  factory(require) {
    'use strict'
    const React = require('react')
    const h = React.createElement
    const NS = 'persistentMode'
    const TAU = Math.PI * 2

    const HANDLE_SIZE = 28
    const RADIUS = HANDLE_SIZE / 2
    const BUTTON_SPAN = HANDLE_SIZE * 1.25
    const INF_HOLD_MS = 1000
    const HOLDING = 'holding' // preview only, never a session value

    /* ------------------------------------------------------------------ */
    /* Dictionaries                                                        */
    /* ------------------------------------------------------------------ */

    const ZH = {
      'dock.aria': '处理中控制',
      'pill.focus': '处理中',
      'pill.persistent': '处理中',
      'pill.paused': '已暂停',
      'pill.blocked': '需要处理',
      'pill.syncing': '同步中…',
      'action.pause': '暂停目标',
      'action.resume': '继续目标',
      'action.edit': '编辑目标',
      'action.clear': '清除目标',
      'action.save': '保存',
      'action.cancel': '取消',
      'objective.label': '目标',
      'objective.placeholder': '例如：完成迁移并跑通全部测试，直到所有用例通过。',
      'rounds.short': '{done}/{max} 轮',
      'time.seconds': '{s}秒',
      'time.minutes': '{m}分{s}秒',
      'time.hours': '{h}时{m}分',
      'budget.tooltip': '软预算 {time}',
      'remaining.elapsed': '预算已用尽',
      'error.generic': '操作失败，请重试。',
      'seat.aria': '模型与推理等级',
      'seat.ariaEffort': '选择模型，当前 {model}，推理等级 {effort}',
      'seat.card': '推理等级',
      'seat.persistent': 'Persistent',
      'seat.persistentSub': '使用额度消耗更快',
      'seat.waitingSub': '下一条消息将成为持续目标',
      'seat.nextMessage': '下次发送生效，当前任务不变',
      'seat.hold': '继续按住即可启用',
      'seat.switchModel': '切换模型：{model}',
      'seat.models': '模型',
      'seat.back': '返回推理等级',
      'seat.loading': '加载模型中…',
      'seat.loadError': '模型目录加载失败',
      'seat.retry': '重试',
      'seat.noModels': '没有可用模型',
      'seat.default': '默认',
      'seat.noEffort': '标准',
      'seat.sliderAria': '点击或拖动切换推理强度。拖过 ∞ 并按住，或直接点击 ∞ 开启持续模式',
      'seat.infinity': '∞ 持续模式',
      'seat.toInfinity': '开启持续模式 ∞',
      'seat.toNormal': '选择普通模式',
      'seat.pending': '处理中…',
      'seat.locked': '当前无法更改模型或推理等级。',
      'seat.noEfforts': '该模型不提供推理等级',
      'effort.off': '关闭',
      'effort.none': '关闭',
      'effort.on': '开启',
      'effort.minimal': '极低',
      'effort.low': '低',
      'effort.light': '轻度',
      'effort.medium': '中',
      'effort.high': '高',
      'effort.xhigh': '极高',
      'effort.extra_high': '超高',
      'effort.max': 'Max',
      'effort.default': '默认',
      'settings.title': '持续模式设置',
      'settings.effort': '开启时的思考强度',
      'settings.hint': '初始强度为 xhigh，列表从 high 开始。保存后在下次开启或恢复持续模式时生效，不会打断当前任务。列表使用强度原名，包含模型目录提供的高强度档位。模型不支持所选档位时保留当前强度。',
      'settings.save': '保存',
      'settings.reset': '恢复 xhigh',
      'settings.saved': '已保存，下次开启或恢复持续模式时生效。',
      'settings.saving': '保存中…',
      'settings.failed': '保存失败，设置可能已在其他窗口更改。请确认当前选择后重试。',
      'settings.loading': '正在加载设置…',
      'settings.unavailable': '插件尚未加载设置，请重载插件后再试。',
      'settings.readOnly': '当前配置为只读，无法保存修改。',
    }
    const EN = {
      'dock.aria': 'Working controls',
      'pill.focus': 'Working',
      'pill.persistent': 'Working',
      'pill.paused': 'Paused',
      'pill.blocked': 'Needs attention',
      'pill.syncing': 'Syncing…',
      'action.pause': 'Pause goal',
      'action.resume': 'Resume goal',
      'action.edit': 'Edit objective',
      'action.clear': 'Clear goal',
      'action.save': 'Save',
      'action.cancel': 'Cancel',
      'objective.label': 'Objective',
      'objective.placeholder': 'For example: finish the migration and make every test pass.',
      'rounds.short': '{done}/{max} rounds',
      'time.seconds': '{s}s',
      'time.minutes': '{m}m {s}s',
      'time.hours': '{h}h {m}m',
      'budget.tooltip': 'Soft budget {time}',
      'remaining.elapsed': 'Budget elapsed',
      'error.generic': 'Something went wrong. Try again.',
      'seat.aria': 'Model and reasoning effort',
      'seat.ariaEffort': 'Select model, current {model}, reasoning effort {effort}',
      'seat.card': 'Reasoning effort',
      'seat.persistent': 'Persistent',
      'seat.persistentSub': 'Burns through your quota faster',
      'seat.waitingSub': 'Your next message becomes the objective',
      'seat.nextMessage': 'Applies to your next message. Current task unchanged.',
      'seat.hold': 'Keep holding to enable',
      'seat.switchModel': 'Switch model: {model}',
      'seat.models': 'Models',
      'seat.back': 'Back to reasoning effort',
      'seat.loading': 'Loading models…',
      'seat.loadError': 'Could not load the model catalog',
      'seat.retry': 'Retry',
      'seat.noModels': 'No models available',
      'seat.default': 'Default',
      'seat.noEffort': 'Standard',
      'seat.sliderAria': 'Reasoning power — click or drag to pick a level; drag past ∞ and hold or click ∞ to engage persistent mode',
      'seat.infinity': '∞ Persistent',
      'seat.toInfinity': 'Engage persistent mode ∞',
      'seat.toNormal': 'Choose normal mode',
      'seat.pending': 'Working…',
      'seat.locked': 'Model and reasoning effort cannot be changed right now.',
      'seat.noEfforts': 'This model offers no reasoning levels',
      'effort.off': 'Off',
      'effort.none': 'Off',
      'effort.on': 'On',
      'effort.minimal': 'Minimal',
      'effort.low': 'Low',
      'effort.light': 'Light',
      'effort.medium': 'Medium',
      'effort.high': 'High',
      'effort.xhigh': 'XHigh',
      'effort.extra_high': 'Extra high',
      'effort.max': 'Max',
      'effort.default': 'Default',
      'settings.title': 'Persistent mode settings',
      'settings.effort': 'Reasoning effort on activation',
      'settings.hint': 'Initially xhigh. The list starts at high. Saved changes apply on the next activation or resume and leave running tasks unchanged. The list uses raw effort IDs, including higher levels from the model catalog. Unsupported levels keep the current effort.',
      'settings.save': 'Save',
      'settings.reset': 'Restore xhigh',
      'settings.saved': 'Saved. Applies on the next activation or resume.',
      'settings.saving': 'Saving…',
      'settings.failed': 'Save failed. Settings may have changed in another window. Check your choice and try again.',
      'settings.loading': 'Loading settings…',
      'settings.unavailable': 'Plugin settings are unavailable. Reload the plugin and try again.',
      'settings.readOnly': 'This configuration is read-only. Changes cannot be saved.',
    }

    /* ------------------------------------------------------------------ */
    /* Stylesheet                                                          */
    /* ------------------------------------------------------------------ */

    const CSS = [
      '.pm-settings{max-width:680px;color:var(--dsw-alias-label-primary,#24272e);font-size:14px;line-height:1.6;}',
      '.pm-settings h3{margin:0 0 10px;font-size:20px;font-weight:600;}',
      '.pm-settings-hint{margin:0 0 24px;color:var(--dsw-alias-label-caption,#787e89);}',
      '.pm-settings-field{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;}',
      '.pm-settings-field label{font-weight:500;}',
      '.pm-settings select{box-sizing:border-box;max-width:100%;min-width:180px;min-height:38px;padding:6px 32px 6px 12px;border:1px solid var(--dsw-alias-border-l2,#dedfe3);border-radius:8px;background:var(--dsw-alias-bg-base,#fff);color:inherit;font:inherit;}',
      '.pm-settings-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:24px;}',
      '.pm-settings button{min-height:36px;padding:6px 16px;border:1px solid var(--dsw-alias-border-l2,#dedfe3);border-radius:8px;background:transparent;color:inherit;font:inherit;cursor:pointer;}',
      '.pm-settings button:first-child{border-color:#7046c5;background:#7046c5;color:#fff;}',
      '.pm-settings :is(select,button):focus-visible{outline:2px solid #8b5cf6;outline-offset:3px;}',
      '.pm-settings :disabled{opacity:.5;cursor:default;}',
      '.pm-settings [role="alert"]{color:var(--dsw-alias-state-error-primary,#dc2626);overflow-wrap:anywhere;}',
      'body[data-ds-dark-theme] .pm-settings{color:var(--dsw-alias-label-primary,#ececf0);}',
      'body[data-ds-dark-theme] .pm-settings select{color-scheme:dark;background:var(--dsw-alias-bg-base,#202126);}',
      /* ---- tokens shared by the dock pill and the seat card ---- */
      '.pm-dock,.pm-seat,.pm-seat-card{--pm-inf-a:#5b21b6;--pm-inf-b:#8b5cf6;--pm-inf-c:#d8b4fe;--pm-blue:#0087fc;--pm-title-blue:#005097;--pm-purple:#53308b;}',
      'body[data-ds-dark-theme] .pm-dock,body[data-ds-dark-theme] .pm-seat,body[data-ds-dark-theme] .pm-seat-card{--pm-inf-a:#a78bfa;--pm-inf-b:#c4b5fd;--pm-inf-c:#f0abfc;--pm-title-blue:#7fb8ff;--pm-purple:#c4a7f5;}',

      /* ---- dock: compact "处理中 <timer>" pill ---- */
      '.pm-dock{box-sizing:border-box;width:100%;margin:0 auto;display:flex;flex-direction:column;justify-content:center;align-items:center;gap:4px;padding:2px 0 0;max-width:calc(var(--dsh-composer-card-max-width,780px) - 4 * var(--dsh-composer-dock-inset,0px));}',
      '.pm-pill{position:relative;display:inline-flex;align-items:center;gap:6px;max-width:100%;box-sizing:border-box;height:28px;padding:0 11px;border-radius:999px;background:color-mix(in srgb,var(--dsw-specific-menu,var(--dsw-alias-bg-layer-1,#fff)) 78%,transparent);backdrop-filter:var(--dsw-menu-backdrop-filter,blur(14px));box-shadow:0 0 0 1px var(--dsw-alias-border-l1,rgba(15,23,42,.08)),0 1px 3px rgba(15,23,42,.04);font-size:12px;line-height:16px;color:var(--dsw-alias-label-secondary,#4b5563);transition:box-shadow .3s ease,padding .2s ease;}',
      '.pm-pill[data-level="2"]{box-shadow:0 0 0 1px rgba(139,92,246,.24),0 2px 10px -5px rgba(109,40,217,.3),0 1px 3px rgba(15,23,42,.04);}',
      '.pm-pill-glyph{flex:none;display:inline-flex;align-items:center;justify-content:center;}',
      '.pm-pill-title{flex:none;font-weight:500;color:var(--dsw-alias-label-primary,#111827);white-space:nowrap;}',
      '.pm-pill-meta{flex:none;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary,#6b7280);white-space:nowrap;}',
      '.pm-pill-time{color:#7c3aed;min-width:2.2em;}',
      'body[data-ds-dark-theme] .pm-pill-time{color:#d8b4fe;}',
      '.pm-actions{flex:none;display:none;align-items:center;gap:0;margin-left:2px;}',
      '.pm-pill:hover .pm-actions,.pm-pill:focus-within .pm-actions{display:flex;}',
      '.pm-pill:focus-visible{outline:2px solid var(--dsw-focus-ring-color,#8b5cf6);outline-offset:2px;}',
      '@media (hover:none){.pm-actions{display:flex;}}',
      '.pm-icon-btn{display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:999px;background:transparent;color:var(--dsw-alias-label-tertiary,#6b7280);cursor:pointer;transition:background .15s ease,color .15s ease;}',
      '.pm-icon-btn:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(139,92,246,.1));color:var(--dsw-alias-label-primary,#111827);}',
      '.pm-icon-btn:focus-visible{outline:2px solid var(--dsw-focus-ring-color,#8b5cf6);outline-offset:1px;}',
      '.pm-icon-btn:disabled{opacity:.4;cursor:default;}',
      '.pm-icon-btn svg{width:14px;height:14px;display:block;}',
      '.pm-edit-row{display:flex;align-items:center;gap:4px;flex:1;min-width:0;}',
      '.pm-pill .pm-edit-row{width:min(420px,70vw);}',
      '.pm-pill .pm-edit-input{height:24px;padding:0 8px;border-radius:999px;font-size:12px;}',
      '.pm-edit-input{flex:1;min-width:0;box-sizing:border-box;height:28px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l2,rgba(139,92,246,.3));background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,#111827);font:inherit;font-size:13px;outline:none;}',
      '.pm-edit-input:focus{border-color:#a855f7;box-shadow:0 0 0 3px rgba(168,85,247,.16);}',
      '.pm-error{margin:0;padding:0 2px;font-size:12px;line-height:17px;color:var(--dsw-alias-state-error-primary,#dc2626);overflow-wrap:anywhere;}',

      /* ---- model seat: trigger (same chip metrics as the stock trigger) ---- */
      '.pm-seat{position:relative;display:flex;min-width:0;}',
      '.pm-seat-trigger{display:flex;align-items:center;gap:4px;min-width:0;max-width:360px;height:28px;padding:0 9px;border:0;border-radius:999px;corner-shape:round;outline:none;background:transparent;color:var(--dsw-alias-label-secondary,#4b5563);font-family:inherit;font-size:13px;line-height:20px;font-weight:400;cursor:pointer;}',
      '.pm-seat-trigger:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,rgba(15,23,42,.05));}',
      '.pm-seat-trigger[data-open="true"]{background:var(--dsw-alias-interactive-bg-hover,rgba(15,23,42,.055));}',
      '.pm-seat-trigger[data-open="true"] .pm-seat-trigger-chev{display:none;}',
      '.pm-seat-trigger:focus-visible{box-shadow:0 0 0 2px var(--dsw-focus-ring-color,#0087fc);}',
      '.pm-seat-trigger:disabled{color:var(--dsw-alias-label-dimmed,#9ca3af);cursor:default;}',
      '.pm-seat-trigger-label{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.pm-seat-trigger-effort{flex:none;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-caption,#8a8b8f);}',
      '.pm-seat-trigger-chev{flex:none;width:12px;height:12px;color:var(--dsw-alias-label-caption,#8a8b8f);transition:transform .12s ease;}',


      /* ---- model seat: the floating reasoning card ---- */
      '.pm-seat-card{--pm-hold:' + INF_HOLD_MS + 'ms;box-sizing:border-box;width:256px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow-y:auto;padding:11px 12px 10px;border-radius:16px;corner-shape:round;border:1px solid #0000001c;background:#fff;box-shadow:0 7px 16px -4px #0002,0 1px 4px #00000005;color:#111827;font-family:inherit;font-size:12px;line-height:16px;outline:none;animation:pm-card-in .14s ease-out;}',
      '@keyframes pm-card-in{from{opacity:0;transform:translateY(4px);}to{opacity:1;transform:none;}}',
      '@media (prefers-reduced-motion:reduce){.pm-seat-card{animation:none;}}',
      'body[data-ds-dark-theme] .pm-seat-card{background:#1f2023;border-color:#34353b;color:#ececf0;box-shadow:0 12px 32px rgba(0,0,0,.5);}',
      '.pm-seat-head{display:flex;flex-direction:column;align-items:center;justify-content:center;min-width:0;min-height:46px;}',
      '.pm-seat-title{margin:0;padding:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:center;font-size:14px;line-height:20px;font-weight:500;color:var(--pm-title-blue);}',
      '.pm-seat-title[data-mode="infinity"]{color:var(--pm-purple);}',
      '.pm-seat-title[data-mode="infinity"] span{animation:none;}',
      '.pm-seat-title[data-mode="holding"] span{color:transparent;background:linear-gradient(90deg,var(--pm-purple) 48%,#929297 52%) 100% 0 / 210% 100%;background-clip:text;animation:pm-hold-title var(--pm-hold) linear both;}',
      '@keyframes pm-hold-title{to{background-position:0 0;}}',
      '.pm-seat-trigger-effort[data-persistent="true"]{color:var(--pm-purple);}',
      '.pm-seat-subline{display:flex;justify-content:center;min-width:0;max-width:100%;margin-top:0;}',
      '.pm-seat-model{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;box-sizing:border-box;min-width:88px;max-width:100%;min-height:58px;padding:6px 12px;margin:0;border:0;border-radius:8px;corner-shape:round;background:transparent;font-family:inherit;font-weight:400;color:#6a6b6d;cursor:pointer;transition:color .15s ease,background .15s ease,transform .15s ease;}',
      '.pm-seat-model:hover:not(:disabled),.pm-seat-model:focus-visible{color:#3a3b3f;background:#f1f1f2;}',
      '.pm-seat-model:active:not(:disabled){transform:scale(.985);}',
      'body[data-ds-dark-theme] .pm-seat-model{background:transparent;color:#a6a8ae;}',
      'body[data-ds-dark-theme] .pm-seat-model:hover:not(:disabled),body[data-ds-dark-theme] .pm-seat-model:focus-visible{color:#e5e6ea;background:#2b2c30;}',
      '.pm-seat-model:disabled{cursor:default;}',
      '.pm-seat-model:focus-visible{outline:2px solid #0087fc;outline-offset:1px;}',
      '.pm-seat-model .pm-seat-title{width:100%;}',
      '.pm-seat-model-meta{display:flex;align-items:center;justify-content:center;gap:2px;min-width:0;max-width:100%;font-size:12px;line-height:16px;}',
      '.pm-seat-model-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.pm-seat-model-name[data-long="true"]{font-size:11px;letter-spacing:-.1px;}',
      '.pm-seat-model-chev{flex:none;width:10px;height:10px;opacity:.85;}',
      '.pm-seat-sub{display:block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:0 2px;font-size:12px;line-height:16px;color:#6a6b6d;}',
      'body[data-ds-dark-theme] .pm-seat-sub{color:#a6a8ae;}',
      '.pm-seat-slider{margin-top:10px;}',
      '@media (prefers-reduced-motion:no-preference){.pm-seat-title span{display:inline-block;animation:pm-step .13s ease-out;}@keyframes pm-step{from{transform:translateY(1.5px);opacity:.72;}}}',
      '.pm-seat-note{margin:10px 0 0;padding:0 2px;font-size:12px;line-height:17px;color:#6a6b6d;overflow-wrap:anywhere;}',
      'body[data-ds-dark-theme] .pm-seat-note{color:#a6a8ae;}',
      '.pm-seat-note[data-error="true"]{color:#c02b2b;}',
      'body[data-ds-dark-theme] .pm-seat-note[data-error="true"]{color:#ff9b9b;}',
      '.pm-seat-retry{margin-left:6px;padding:1px 8px;border:1px solid #dedede;border-radius:999px;background:#fff;color:#005097;font:inherit;font-size:12px;cursor:pointer;}',
      '.pm-seat-retry:hover{background:#f3f8ff;}',

      /* ---- model list view ---- */
      '.pm-seat-list-head{display:flex;align-items:center;gap:4px;margin:-2px -4px 4px;padding-bottom:5px;border-bottom:1px solid #efeff1;}',
      'body[data-ds-dark-theme] .pm-seat-list-head{border-bottom-color:#303136;}',
      '.pm-seat-back{display:grid;place-items:center;width:24px;height:24px;padding:0;border:0;border-radius:7px;background:transparent;color:#6a6b6d;cursor:pointer;}',
      '.pm-seat-back:hover{background:rgba(15,23,42,.06);color:#111827;}',
      'body[data-ds-dark-theme] .pm-seat-back:hover{background:rgba(255,255,255,.08);color:#fff;}',
      '.pm-seat-back:focus-visible{outline:2px solid #0087fc;outline-offset:1px;}',
      '.pm-seat-back svg{width:14px;height:14px;}',
      '.pm-seat-list-title{font-size:13px;line-height:18px;font-weight:600;color:#111827;}',
      'body[data-ds-dark-theme] .pm-seat-list-title{color:#f0f0f4;}',
      '.pm-seat-groups{max-height:288px;overflow-y:auto;overscroll-behavior:contain;margin:0 -4px;padding:0 4px;}',
      '.pm-seat-group{padding:4px 0 2px;}',
      '.pm-seat-group-name{padding:2px 8px 3px;font-size:11px;line-height:15px;font-weight:500;color:#8a8b8f;position:sticky;top:0;background:#fff;z-index:1;}',
      'body[data-ds-dark-theme] .pm-seat-group-name{background:#1f2023;color:#9a9ca3;}',
      '.pm-seat-model-row{display:flex;align-items:center;justify-content:space-between;gap:8px;box-sizing:border-box;width:100%;min-height:30px;padding:5px 8px;border:0;border-radius:8px;background:transparent;color:#1f2329;font-family:inherit;font-size:13px;line-height:19px;text-align:start;cursor:pointer;}',
      '.pm-seat-model-row:hover:not(:disabled){background:rgba(15,23,42,.05);}',
      '.pm-seat-model-row:focus-visible{outline:2px solid #0087fc;outline-offset:-2px;}',
      '.pm-seat-model-row[aria-checked="true"]{background:rgba(0,135,252,.07);font-weight:500;}',
      '.pm-seat-model-row:disabled{opacity:.55;cursor:default;}',
      'body[data-ds-dark-theme] .pm-seat-model-row{color:#e7e8ec;}',
      'body[data-ds-dark-theme] .pm-seat-model-row:hover:not(:disabled){background:rgba(255,255,255,.07);}',
      '.pm-seat-model-row-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.pm-seat-model-row svg{flex:none;width:14px;height:14px;color:#0087fc;}',
      'body[data-ds-dark-theme] .pm-seat-model-row svg{color:#5fb2ff;}',

      /* Track, animated outline and fixed hit areas share one coordinate system. */
      '.pm-rs{position:relative;width:100%;height:28px;touch-action:none;user-select:none;-webkit-user-select:none;cursor:pointer;--pm-edge:#0002;--pm-paper:#fff;}',
      '.pm-rs[data-dragging="true"]{cursor:grabbing;}',
      '.pm-rs[data-pending="true"]{cursor:progress;}',
      // Keep curvature tied to the full rail. Rounding the moving clip would
      // shrink its radius at the first stop and expose blue beside the thumb.
      '.pm-rs-track,.pm-rs-fill{position:absolute;top:2px;bottom:2px;left:0;pointer-events:none;border-radius:12px;}',
      '.pm-rs-track{width:var(--pm-track);background:#e9e9e9;}',
      '.pm-rs-fill{right:0;clip-path:inset(0 var(--pm-clip) 0 0);background:var(--pm-blue);overflow:hidden;}',
      '.pm-rs-fill:before,.pm-rs-fill:after{content:"";position:absolute;inset:0;opacity:0;transition:opacity .14s linear;}',
      '.pm-rs-fill:before{background:linear-gradient(96deg,#134ddd,#5659ed 22%,#9376ff 44%,#995eff 63%,#8a66ff 85%);}',
      '.pm-rs-fill:after{background:linear-gradient(96deg,#321958,#684494 20%,#4d3375 39%,#351c58 55%,#694493 75%,#321958);background-size:200% 100%;}',
      '@media (prefers-reduced-motion:no-preference){.pm-rs[data-mode="infinity"] .pm-rs-fill:after{animation:pm-drift 8s linear infinite;}}',
      '@keyframes pm-drift{to{background-position:200% 50%;}}',
      '.pm-rs:not([data-mode="effort"]) .pm-rs-fill:before,.pm-rs[data-mode="infinity"] .pm-rs-fill:after{opacity:1;}',
      '.pm-rs-canvas{position:absolute;inset:0;z-index:1;display:block;width:100%;height:100%;}',
      '.pm-rs-tick{position:absolute;top:50%;width:4px;height:4px;border-radius:50%;corner-shape:round;background:#b5b6b6;transform:translate(-50%,-50%);pointer-events:none;transition:background-color .12s,opacity .14s,scale .14s;}',
      '.pm-rs-tick[data-inside="true"]{background:#ffffff59;}',
      '.pm-rs[data-mode="max"] .pm-rs-tick{opacity:.55;scale:.72;}',
      '.pm-rs[data-mode="holding"] .pm-rs-tick,.pm-rs[data-mode="infinity"] .pm-rs-tick{opacity:0;scale:.65;}',
      '.pm-rs-shape{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none;fill:var(--pm-paper);stroke:var(--pm-edge);stroke-width:.5;}',
      '.pm-rs-thumb,.pm-rs-inf{position:absolute;top:0;display:grid;place-items:center;box-sizing:border-box;width:28px;height:28px;border-radius:50%;corner-shape:round;padding:0;border:0;background:transparent;outline:none;touch-action:none;}',
      '.pm-rs-thumb{left:0;cursor:grab;will-change:transform;}',
      '.pm-rs-thumb[data-dragging="true"]{cursor:grabbing;}',
      '.pm-rs-inf{right:0;cursor:pointer;color:#767778;transition:color .15s;}',
      '.pm-rs-inf:hover{color:#53308b;}',
      '.pm-rs[data-mode="infinity"] .pm-rs-inf{color:#53308b;transition:none;}',
      '.pm-rs[data-dragging="true"] .pm-rs-shape{filter:drop-shadow(0 1px 3px #00000010);}',
      '.pm-rs-inf[aria-hidden="true"]{pointer-events:none;opacity:1;}',
      '.pm-rs[data-mode="holding"] .pm-rs-inf{color:#d5d5d7;}',
      '.pm-rs-ink{position:absolute;color:#53308b;}',
      '.pm-rs-ink path{stroke-dasharray:1;animation:pm-hold-ink var(--pm-hold) linear both;}',
      '@keyframes pm-hold-ink{from{stroke-dashoffset:1;}to{stroke-dashoffset:0;}}',
      '@media (prefers-reduced-motion:reduce){.pm-rs-ink path,.pm-seat-title[data-mode="holding"] span{animation-timing-function:steps(4);}}',
      '@media (forced-colors:active){.pm-seat-title[data-mode="holding"] span{color:CanvasText;}}',
      '.pm-rs-inf:focus-visible,.pm-rs-thumb[data-pointer-mode="false"]:focus-visible{outline:2px solid var(--pm-blue);outline-offset:1px;}',
      'body[data-ds-dark-theme] .pm-rs{--pm-paper:#f7f7fa;--pm-edge:#0003;}',
      'body[data-ds-dark-theme] .pm-rs-track{background:#ffffff21;}',
      '@media (prefers-reduced-motion:reduce){.pm-seat-trigger-chev,.pm-rs-tick,.pm-rs-fill:before,.pm-rs-fill:after,.pm-rs-inf,.pm-pill{transition:none!important;}}',
    ].join('\n')

    /* ------------------------------------------------------------------ */
    /* Small helpers                                                       */
    /* ------------------------------------------------------------------ */

    function clamp(value, min, max) {
      return value < min ? min : value > max ? max : value
    }

    function errorText(error) {
      return error instanceof Error ? error.message : String(error)
    }

    // Effort ids that have a curated localized label (matches Codex's Chinese
    // effort names: 轻度 / 低 / 中 / 高 / 极高 / Max). Unknown ids fall back to
    // the catalog's own display name.
    const EFFORT_LABELS = {
      off: 'effort.off', none: 'effort.none', on: 'effort.on', minimal: 'effort.minimal',
      low: 'effort.low', light: 'effort.light', medium: 'effort.medium', high: 'effort.high',
      xhigh: 'effort.xhigh', extra_high: 'effort.extra_high', max: 'effort.max', default: 'effort.default',
    }

    function effortLabel(level, t) {
      const key = level && EFFORT_LABELS[level.id]
      if (key) {
        const text = t(key)
        if (text && text !== key) return text
      }
      return level && level.name ? level.name : (level && level.id ? level.id : '')
    }

    function formatDuration(ms) {
      const minutes = Math.max(0, Math.ceil(ms / 60000))
      const hours = Math.floor(minutes / 60)
      const rest = minutes % 60
      if (hours > 0 && rest > 0) return `${hours}h ${rest}m`
      if (hours > 0) return `${hours}h`
      return `${Math.max(1, minutes)}m`
    }

    /** Compact live timer shown next to the state label (e.g. 12秒 / 3分05秒 / 2时10分). */
    function formatElapsed(ms, t) {
      const total = Math.max(0, Math.floor(ms / 1000))
      const seconds = total % 60
      const minutes = Math.floor(total / 60) % 60
      const hours = Math.floor(total / 3600)
      if (hours > 0) return t('time.hours', { h: hours, m: minutes })
      if (minutes > 0) return t('time.minutes', { m: minutes, s: seconds < 10 ? '0' + seconds : String(seconds) })
      return t('time.seconds', { s: seconds })
    }

    /* ------------------------------------------------------------------ */
    /* Icons                                                               */
    /* ------------------------------------------------------------------ */

    function Svg(props) {
      return h('svg', {
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: props.strokeWidth || 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        className: props.className,
        'aria-hidden': true,
        focusable: false,
      }, props.children)
    }

    /** Gradient ∞ glyph — the persistent-mode mark (dock). Muted mode is currentColor. */
    function InfinityGlyph({ size = 16, muted = false, className }) {
      const rawId = React.useId()
      const id = 'pmg' + rawId.replace(/[^a-zA-Z0-9]/g, '')
      return h('svg', {
        className,
        width: size,
        height: Math.round((size * 14 / 24) * 100) / 100,
        viewBox: '0 0 24 14',
        'aria-hidden': true,
        focusable: false,
        style: { display: 'block', flex: 'none', overflow: 'visible' },
      },
        muted ? null : h('defs', null,
          h('linearGradient', { id, x1: '0', y1: '0', x2: '1', y2: '0.4' },
            h('stop', { offset: '0', style: { stopColor: 'var(--pm-inf-a)' } }),
            h('stop', { offset: '0.55', style: { stopColor: 'var(--pm-inf-b)' } }),
            h('stop', { offset: '1', style: { stopColor: 'var(--pm-inf-c)' } }))),
        h('path', {
          d: 'M12 7 C10.2 4.6 8.4 2.2 5.8 2.2 C3.2 2.2 1.6 4.2 1.6 7 C1.6 9.8 3.2 11.8 5.8 11.8 C8.4 11.8 10.2 9.4 12 7 C13.8 4.6 15.6 2.2 18.2 2.2 C20.8 2.2 22.4 4.2 22.4 7 C22.4 9.8 20.8 11.8 18.2 11.8 C15.6 11.8 13.8 9.4 12 7 Z',
          fill: 'none',
          stroke: muted ? 'currentColor' : 'url(#' + id + ')',
          pathLength: 1,
          strokeWidth: muted ? 1.45 : 1.9,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }))
    }

    function IconPause() {
      return h('svg', { viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false },
        h('rect', { x: 6, y: 5, width: 4, height: 14, rx: 1.2, fill: 'currentColor' }),
        h('rect', { x: 14, y: 5, width: 4, height: 14, rx: 1.2, fill: 'currentColor' }))
    }
    function IconPlay() {
      return h('svg', { viewBox: '0 0 24 24', 'aria-hidden': true, focusable: false },
        h('path', { fill: 'currentColor', d: 'M7.5 4.6v14.8a1 1 0 0 0 1.53.85l11.6-7.4a1 1 0 0 0 0-1.7L9.03 3.75A1 1 0 0 0 7.5 4.6Z' }))
    }
    function IconEdit() {
      return h(Svg, null,
        h('path', { d: 'M4.5 19.5h4L19 9a2.1 2.1 0 0 0-3-3L5.5 16.5l-1 3Z' }),
        h('path', { d: 'M13.5 7.5l3 3' }))
    }
    function IconTrash() {
      return h(Svg, null,
        h('path', { d: 'M4 7h16' }),
        h('path', { d: 'M9.5 7V4.8h5V7' }),
        h('path', { d: 'M6.5 7l1 12.2h9l1-12.2' }),
        h('path', { d: 'M10 11v5M14 11v5' }))
    }
    function IconCheck() {
      return h(Svg, null, h('path', { d: 'M5 12.5l4.5 4.5L19 7' }))
    }
    function IconClose() {
      return h(Svg, null, h('path', { d: 'M6 6l12 12M18 6L6 18' }))
    }
    function IconChevronRight({ className }) {
      return h(Svg, { className, strokeWidth: 2.2 }, h('path', { d: 'M9 6l6 6-6 6' }))
    }
    function IconChevronDown({ className }) {
      return h(Svg, { className, strokeWidth: 2.2 }, h('path', { d: 'M6 9l6 6 6-6' }))
    }
    function IconChevronLeft({ className }) {
      return h(Svg, { className, strokeWidth: 2.2 }, h('path', { d: 'M15 6l-6 6 6 6' }))
    }

    function ActionButton({ label, onClick, disabled, children }) {
      return h('button', {
        type: 'button',
        className: 'pm-icon-btn',
        'aria-label': label,
        title: label,
        disabled: !!disabled,
        onClick,
      }, children)
    }

    /* ------------------------------------------------------------------ */
    /* Particle field                                                     */
    /* ------------------------------------------------------------------ */

    // Rewritten for this plugin. Jittered phase strata distribute dots along the path.
    // Each dot follows a cyclic sequence of independently generated heights.
    // Persistent mode blends into a Gerono lemniscate using the same clock.
    function createParticleField(width, seed = 0x51f15e) {
      if (!Number.isFinite(width) || width <= 0) return []
      let state = (seed >>> 0) || 1
      const random = () => {
        state ^= state << 13
        state ^= state >>> 17
        state ^= state << 5
        return (state >>> 0) / 0x100000000
      }
      const count = Math.max(72, Math.min(192, Math.ceil(width / 1.6)))
      return Array.from({ length: count }, (_, index) => {
        const layer = index % 3
        const streak = index % 11 === 4
        return {
          start: (index + random()) / count,
          base: index % 6 === 0,
          speed: (.025 + layer * .012 + random() * .018) * (streak ? 1.75 : 1),
          direction: index % 7 === 2 ? -1 : 1,
          surge: .006 + random() * .008,
          pulseRate: .45 + random() * .75,
          pulsePhase: TAU * random(),
          flutter: .2 + random() * .6,
          flutterRate: .65 + random() * .9,
          flutterPhase: TAU * random(),
          shimmerRate: .35 + random() * .5,
          shimmerPhase: TAU * random(),
          streak,
          trailSteps: streak ? 5 : 2,
          radius: (streak ? .85 : .45 + layer * .2) + random() * .25,
          opacity: streak ? .78 : .24 + layer * .16,
          spread: .86 + layer * .05,
          segmentSeconds: 2.4 + random() * 3.6,
          offset: random() * 6,
          heights: Array.from({ length: 6 }, () => .12 + .76 * random()),
        }
      })
    }

    // Integrating a sinusoidal velocity analytically keeps frame-rate changes
    // from accumulating phase error. Every dot has its own rhythm and direction.
    function particleProgress(dot, seconds) {
      const surge = dot.surge * (Math.sin(seconds * dot.pulseRate + dot.pulsePhase) - Math.sin(dot.pulsePhase))
      return dot.start + dot.direction * (seconds * dot.speed + surge)
    }

    function sampleParticle(dot, seconds, width, height, charge = 0) {
      const wrap = (value, period) => ((value % period) + period) % period
      const path = seconds / dot.segmentSeconds + dot.offset
      const segment = Math.floor(path)
      const u = path - segment
      const blend = u * u * (3 - 2 * u)
      const from = dot.heights[wrap(segment, dot.heights.length)]
      const to = dot.heights[wrap(segment + 1, dot.heights.length)]
      const inset = Math.min(3, height / 2)
      const cycle = wrap(particleProgress(dot, seconds), 1)
      const traverse = cycle < .5 ? cycle * 2 : (1 - cycle) * 2
      const driftX = (traverse * traverse * (3 - 2 * traverse)) * (width + 16) - 8
      const driftY = inset + Math.max(0, height - inset * 2) * (from + (to - from) * blend)
      const phase = TAU * cycle
      const extentX = Math.max(0, width / 2 - 8 - dot.radius) * dot.spread
      const extentY = Math.max(0, height / 2 - 3 - dot.radius) * dot.spread
      const tangentX = extentX * Math.cos(phase)
      const tangentY = extentY * 2 * Math.cos(phase * 2)
      const length = Math.max(1, Math.hypot(tangentX, tangentY))
      const flutter = dot.flutter * Math.sin(seconds * dot.flutterRate + dot.flutterPhase) * Math.sin(phase)
      const loopX = width / 2 + extentX * Math.sin(phase) - tangentY / length * flutter
      const loopY = height / 2 + extentY * Math.sin(phase * 2) + tangentX / length * flutter
      const mix = clamp(charge, 0, 1)
      const weight = mix * mix * (3 - 2 * mix)
      const x = driftX + (loopX - driftX) * weight
      const light = .72 + .28 * (.5 + .5 * Math.sin(seconds * dot.shimmerRate + dot.shimmerPhase))
      return {
        x,
        y: driftY + (loopY - driftY) * weight,
        radius: dot.radius * (.82 + light * .18),
        opacity: dot.opacity * light * Math.max(0, Math.min(1, x / 10, (width - x) / 10)),
      }
    }

    /* ------------------------------------------------------------------ */
    /* Reasoning power slider                                              */
    /* ------------------------------------------------------------------ */

    // Work in handle-left coordinates. Ordinary levels occupy the rail,
    // while the final button owns a separate hold and release zone.
    function sliderLayout(width, count, space = Infinity) {
      const max = Math.max(1, width - HANDLE_SIZE - BUTTON_SPAN)
      const end = max + BUTTON_SPAN
      const reach = clamp(space, BUTTON_SPAN, HANDLE_SIZE * 2.8)
      return {
        max, end, enter: max + reach, exit: max + reach - RADIUS / 2,
        pick: x => Math.round(clamp(x / max, 0, 1) * (count - 1)),
        position: index => index === count ? end : count === 1 ? max : max * index / (count - 1),
        follow: x => x <= max ? Math.max(0, x)
          : max + RADIUS * 1.04 * Math.sin(Math.min(1, (x - max) / reach) * Math.PI / 2),
      }
    }

    // Contour a pair of circular signed distance fields. A compact cubic
    // smooth minimum rounds the seam. Only the facing halves need sampling.
    function liquidPath(x, end, r, button) {
      const disk = (cx, radius) => `M${cx} ${-radius}a${radius} ${radius} 0 1 1 0 ${2 * radius}a${radius} ${radius} 0 1 1 0 ${-2 * radius}Z`
      const span = end - x
      if (span <= Math.abs(r - button) + .05) return r > button ? disk(x, r) : disk(end, button)
      const softness = Math.min(RADIUS * .88, span * span / (2.4 * Math.max(r, button)))
      if (span - r - button >= softness / 3) return disk(x, r) + disk(end, button)
      const halfHeight = offset => {
        let low = 0, high = Math.max(r, button) + softness
        for (let i = 0; i < 10; i++) {
          const y = (low + high) / 2
          const a = Math.hypot(offset, y) - r
          const b = Math.hypot(span - offset, y) - button
          const weight = Math.max(0, 1 - Math.abs(a - b) / softness)
          if (Math.min(a, b) < softness * weight ** 3 / 6) low = y
          else high = y
        }
        return low
      }
      const upper = [], lower = []
      const slices = Math.ceil(span * 1.5)
      for (let i = 1; i < slices; i++) {
        const dx = span * i / slices
        const px = (x + dx).toFixed(2)
        const py = halfHeight(dx).toFixed(2)
        upper.push(px + ',' + -py)
        lower.push(px + ',' + py)
      }
      return `M${x} ${-r} ${upper.join(' ')} ${end} ${-button} A${button} ${button} 0 0 1 ${end} ${button} L${lower.reverse().join(' ')} ${x} ${r} A${r} ${r} 0 0 1 ${x} ${-r}Z`
    }

    // Timed poses, with zero velocity at each apex. The travelling handle
    // arrives first, then the merged circle expands, recoils and settles.
    function lockPose(elapsed) {
      const smooth = (start, duration) => {
        const u = clamp((elapsed - start) / duration, 0, 1)
        return u * u * (3 - 2 * u)
      }
      const travel = smooth(0, 86)
      const swell = 3.75 * smooth(0, 90) - 4.25 * smooth(90, 100)
        + .6 * smooth(190, 90) - .1 * smooth(280, 80)
      return { travel, swell }
    }

    function useSliderPaint(rootRef, thumbRef, gesture, count, shown) {
      const pathRef = React.useRef(null)
      const canvasRef = React.useRef(null)
      const paint = React.useRef(null)
      React.useLayoutEffect(() => {
        const root = rootRef.current
        const canvas = canvasRef.current
        const ctx = canvas.getContext('2d')
        const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
        let width, layout, x, target, last, frame = 0
        let level = shown, hover = false, grow = 0, lock = null
        let dots = [], field = 0, charge = 0, flowTime = 0
        const approach = (from, to, dt, speed) => {
          if (motion.matches || Math.abs(to - from) < .001) return to
          return from + (to - from) * (1 - Math.exp(-dt / speed))
        }
        const outline = (swell, progress) => {
          const pull = clamp((x - layout.max) / RADIUS, 0, 1)
          const radius = RADIUS + swell
          const stretch = level === count ? 0 : pull
          const grip = radius + (1 - pull) * grow + stretch * 1.6
          const button = radius - stretch * 1.25 * Math.max(0, 1 - progress * 6) ** 2
          thumbRef.current.style.transform = 'translate3d(' + x + 'px,0,0)'
          root.style.setProperty('--pm-track', (HANDLE_SIZE + Math.max(x, layout.max)) + 'px')
          root.style.setProperty('--pm-clip', (x < .01 ? width : width - x - RADIUS) + 'px')
          pathRef.current.setAttribute('d', liquidPath(x + RADIUS, width - RADIUS, grip, button))
        }
        const particles = (dt, now) => {
          if (!ctx) return
          ctx.clearRect(0, 0, width, 24)
          if (!field || motion.matches) return
          // Integrate visible frame time. Mode changes alter velocity smoothly
          // without rescaling elapsed time or resetting particle positions.
          flowTime += dt / 1000 * (1 + charge * 1.8)
          const pulse = !lock ? 0 : Math.max(0, 1 - (now - lock.start) / 360) ** 2
          ctx.fillStyle = '#fff'
          for (const dot of dots) {
            const visibility = dot.base ? 1 : charge * charge
            if (visibility < .001) continue
            // Trails sample the same path as the head and fade in with charge.
            const tail = charge > .01 ? dot.trailSteps : 0
            for (let trail = tail; trail >= 0; trail--) {
              const point = sampleParticle(dot, flowTime - trail * (dot.streak ? .09 : .055), width, 24, charge)
              const edge = clamp((x + RADIUS - point.x) / 6, 0, 1)
              ctx.globalAlpha = clamp(field * point.opacity * edge * visibility * (1 + charge * .6)
                * (trail ? charge * (dot.streak ? .42 : .22) / trail : 1), 0, 1)
              if (ctx.globalAlpha <= 0) continue
              ctx.beginPath()
              ctx.arc(point.x, point.y, point.radius * (trail ? .9 - trail / (tail + 1) * .45 : 1 + pulse * .25), 0, TAU)
              ctx.fill()
            }
          }
          ctx.globalAlpha = 1
        }
        const tick = now => {
          const dt = clamp(now - last, 0, 50)
          last = now
          const drag = gesture.current
          const progress = drag?.deadline == null ? 0 : clamp(1 + (now - drag.deadline) / INF_HOLD_MS, 0, 1)
          const wantedGrow = !motion.matches && (drag || hover) && level !== count ? 2 : 0
          const oldGrow = grow, oldX = x
          grow = approach(grow, wantedGrow, dt, 48)
          let swell = 0
          if (lock) dirty = true
          if (lock && !motion.matches) {
            const pose = lockPose(now - lock.start)
            x = lock.from + (target - lock.from) * pose.travel
            swell = pose.swell
            if (now - lock.start >= 360) lock = null
          } else {
            lock = null
            x = drag ? target : approach(x, target, dt, 36)
          }
          if (x !== oldX || oldGrow !== grow || (drag?.deadline != null && progress < .2) || dirty) outline(swell, progress)
          dirty = false
          const wanted = ctx && !motion.matches && level >= count - 1 ? 1 : 0
          if (field || wanted) {
            field = approach(field, wanted, dt, 140)
            charge = approach(charge, level === count ? 1 : progress * progress * .7, dt, 200)
            particles(dt, now)
          }
          frame = lock || x !== target || grow !== wantedGrow || field || wanted
            ? requestAnimationFrame(tick) : 0
        }
        let dirty = false
        function wake() {
          if (frame || document.hidden) return
          last = performance.now()
          frame = requestAnimationFrame(tick)
        }
        const resize = () => {
          width = root.getBoundingClientRect().width
          layout = sliderLayout(width, count)
          const scale = Math.min(window.devicePixelRatio || 1, 2.5)
          canvas.width = Math.round(width * scale)
          canvas.height = Math.round(24 * scale)
          if (ctx) ctx.setTransform(scale, 0, 0, scale, 0, 0)
          lock = null
          x = target = layout.position(level)
          dots = createParticleField(width)
          field = ctx && !motion.matches && level >= count - 1 ? 1 : 0
          charge = level === count ? field : 0
          last = performance.now()
          outline(0, 0)
          particles(0, last)
          wake()
        }
        paint.current = {
          move(next, position, engage = false) {
            if (engage && !motion.matches) lock = { start: performance.now(), from: x }
            else if (next !== level || position != null) lock = null
            level = next
            target = position ?? layout.position(next)
            dirty = true
            wake()
          },
          hover(active) { hover = active; wake() },
        }
        resize()
        const observer = new ResizeObserver(() => {
          if (root.getBoundingClientRect().width === width) return
          gesture.current?.cancel()
          resize()
        })
        observer.observe(root)
        const sync = () => {
          dirty = true
          if (document.hidden) {
            cancelAnimationFrame(frame)
            frame = 0
          } else {
            last = performance.now()
            wake()
          }
        }
        motion.addEventListener('change', sync)
        document.addEventListener('visibilitychange', sync)
        return () => {
          cancelAnimationFrame(frame)
          observer.disconnect()
          motion.removeEventListener('change', sync)
          document.removeEventListener('visibilitychange', sync)
          paint.current = null
        }
      }, [count])
      return { pathRef, canvasRef, paint }
    }

    function ReasoningSlider({ levels, value, preview, onPreview, pending, disabled, onChange, t, keyboardEntry }) {
      const count = levels.length
      const last = count - 1
      const inactive = pending || disabled
      const holding = preview === HOLDING
      const shown = holding ? last : preview ?? value
      const atInfinity = shown === count
      const mode = holding ? HOLDING : atInfinity ? 'infinity' : shown === last ? 'max' : 'effort'
      const fraction = index => last ? Math.min(last, index) / last : 1
      const rootRef = React.useRef(null)
      const thumbRef = React.useRef(null)
      const gesture = React.useRef(null)
      const [pointerMode, setPointerMode] = React.useState(!keyboardEntry)

      const { paint, pathRef, canvasRef } = useSliderPaint(rootRef, thumbRef, gesture, count, shown)
      React.useLayoutEffect(() => {
        if (!gesture.current) paint.current.move(shown)
      }, [shown, preview, count])

      const previewStop = (drag, next) => {
        if (next === drag.stop) return
        drag.stop = next
        onPreview(next)
      }
      const update = (drag, clientX) => {
        const { layout, origin, start } = drag
        if (clientX !== start) drag.moved = true
        if (!drag.moved && drag.grabbed) return
        const x = origin + clientX - start
        if (drag.leaving) {
          if (clientX > start - RADIUS) {
            paint.current.move(count, layout.end - clamp(start - clientX, 0, RADIUS) * .4)
            return
          }
          drag.leaving = false
        }
        if (x < layout.exit) {
          clearTimeout(drag.timer)
          drag.deadline = null
        } else if (drag.stop === count || drag.deadline !== null) {
          return
        } else if (drag.moved && x >= layout.enter) {
          drag.deadline = performance.now() + INF_HOLD_MS
          drag.timer = setTimeout(() => {
            if (gesture.current !== drag || drag.deadline === null) return
            paint.current.move(count, undefined, true)
            previewStop(drag, count)
          }, INF_HOLD_MS)
        }
        const index = layout.pick(x)
        paint.current.move(index, drag.moved ? layout.follow(x) : clamp(x, 0, layout.max))
        previewStop(drag, drag.deadline === null ? index : HOLDING)
      }
      const begin = event => {
        if (inactive || gesture.current || !event.isPrimary || event.button !== 0 || event.target.closest('.pm-rs-inf')) return
        event.preventDefault()
        const root = event.currentTarget
        const rect = root.getBoundingClientRect()
        const grabbed = thumbRef.current.contains(event.target)
        const start = event.clientX
        const origin = grabbed ? thumbRef.current.getBoundingClientRect().left - rect.left : start - rect.left - HANDLE_SIZE / 2
        // Reserve only as much pull as fits between Max and the viewport edge.
        const maxPointerX = rect.right - HANDLE_SIZE - BUTTON_SPAN + (start - rect.left - origin)
        const drag = {
          root, start, origin, grabbed, id: event.pointerId, cancel: () => end(null),
          leaving: grabbed && atInfinity,
          layout: sliderLayout(rect.width, count, window.innerWidth - maxPointerX - 2),
          deadline: null, moved: false,
          stop: null,
        }
        gesture.current = drag
        root.setPointerCapture(drag.id)
        setPointerMode(true)
        thumbRef.current.focus({ preventScroll: true })
        if (grabbed) {
          paint.current.move(value, origin)
          previewStop(drag, value)
        } else update(drag, start)
      }

      const end = (event, save = false) => {
        const drag = gesture.current
        if (!drag || (event && event.pointerId !== drag.id)) return
        if (save && !inactive) update(drag, event.clientX)
        gesture.current = null
        clearTimeout(drag.timer)
        if (drag.root.hasPointerCapture(drag.id)) drag.root.releasePointerCapture(drag.id)
        onPreview(null)
        if (!save || inactive) {
          paint.current?.move(value)
          return
        }
        // Resolve a pointerup at the deadline even if the timer is queued.
        const next = drag.deadline === null ? drag.stop
          : performance.now() >= drag.deadline ? count : last
        paint.current.move(next)
        if (next !== value) onChange(next)
      }
      React.useLayoutEffect(() => {
        const cancel = () => end(null)
        window.addEventListener('blur', cancel)
        document.addEventListener('visibilitychange', cancel)
        return () => {
          window.removeEventListener('blur', cancel)
          document.removeEventListener('visibilitychange', cancel)
          cancel()
        }
      }, [inactive, value, count])

      const keyDown = event => {
        if (inactive || gesture.current || event.target !== thumbRef.current) return
        const lower = Math.max(0, value - 1)
        const higher = atInfinity ? count : Math.min(last, value + 1)
        const keys = { Home: 0, End: last, ArrowRight: higher, ArrowUp: higher, ArrowDown: lower, ArrowLeft: lower }
        if (!Object.hasOwn(keys, event.key)) return
        event.preventDefault()
        setPointerMode(false)
        if (value !== keys[event.key]) onChange(keys[event.key])
      }

      const handle = h('div', {
        ref: thumbRef, role: 'slider', className: 'pm-rs-thumb', tabIndex: inactive ? -1 : 0,
        'aria-disabled': !!inactive, 'aria-label': t('seat.sliderAria'), 'aria-orientation': 'horizontal',
        'aria-valuemin': 0, 'aria-valuemax': count, 'aria-valuenow': shown,
        'aria-valuetext': holding ? t('seat.hold') : atInfinity ? t('seat.infinity') : effortLabel(levels[shown], t),
        'data-pointer-mode': pointerMode,
        onBlur: () => setPointerMode(false), onKeyDown: keyDown,
        'data-dragging': preview !== null,
        onPointerEnter: () => paint.current?.hover(true),
        onPointerLeave: () => paint.current?.hover(false),
      })

      const button = h('button', {
        type: 'button', className: 'pm-rs-inf', disabled: inactive || atInfinity,
        'aria-hidden': atInfinity, 'aria-label': t('seat.toInfinity'), title: t('seat.toInfinity'),
        onClick: event => {
          if (inactive || atInfinity || gesture.current) return
          setPointerMode(event.detail > 0)
          thumbRef.current.focus({ preventScroll: true })
          onChange(count)
        },
      }, h(InfinityGlyph, { size: 16, muted: true }),
        holding && h(InfinityGlyph, { className: 'pm-rs-ink', size: 16, muted: true }))

      return h('div', {
        ref: rootRef, className: 'pm-rs', 'data-mode': mode, 'data-dragging': preview !== null,
        'data-pending': pending,
        onPointerDown: begin,
        onPointerMove: event => {
          const drag = gesture.current
          if (drag && drag.id === event.pointerId) update(drag, event.clientX)
        },
        onPointerUp: event => end(event, true), onPointerCancel: end, onLostPointerCapture: end,
      },
        h('div', { className: 'pm-rs-track', 'aria-hidden': true }),
        h('div', { className: 'pm-rs-fill', 'aria-hidden': true },
          h('canvas', { ref: canvasRef, className: 'pm-rs-canvas' })),
        levels.map((level, i) => h('span', {
          key: level.id, className: 'pm-rs-tick', 'aria-hidden': true, 'data-inside': i <= shown,
          style: { left: `calc(${RADIUS}px + (100% - ${HANDLE_SIZE + BUTTON_SPAN}px) * ${fraction(i)})` },
        })),
        h('svg', { className: 'pm-rs-shape', 'aria-hidden': true },
          h('path', { ref: pathRef, transform: 'translate(0 ' + RADIUS + ')' })),
        handle, button)
    }


    /* ------------------------------------------------------------------ */
    /* Activation hook (live read + activation events)                     */
    /* ------------------------------------------------------------------ */

    function useGoalActivation(readActivation, subscribeActivation, sessionId, goal, running, subscribeReset) {
      const [activation, setActivation] = React.useState(undefined)
      const goalId = goal ? goal.id : undefined
      const revision = goal ? goal.revision : undefined
      const phase = goal ? goal.phase : undefined
      React.useEffect(() => {
        let cancelled = false
        let liveVersion = 0
        let requestId = 0
        const publish = (value) => setActivation({ sessionId, goalId, revision, value })
        if (!goalId || phase !== 'active') {
          setActivation(undefined)
          return undefined
        }
        // Subscribe before reading. A live notification received during the
        // request supersedes that request's possibly older snapshot.
        const off = subscribeActivation((next) => {
          if (cancelled) return
          if (next && (next.id !== goalId || next.revision !== revision)) return
          liveVersion++
          publish(next?.activation)
        })
        const refresh = () => {
          const request = ++requestId
          const version = liveVersion
          Promise.resolve().then(readActivation).then((result) => {
            if (cancelled || request !== requestId || version !== liveVersion) return
            const next = result?.ok ? result.value : undefined
            if (next?.id === goalId && next.revision === revision) publish(next.activation)
          }, () => { /* activation stays unknown; a later revision or running change retries */ })
        }
        refresh()
        const offReset = subscribeReset?.(() => {
          liveVersion++
          publish(undefined)
          refresh()
        })
        window.addEventListener('focus', refresh)
        return () => {
          cancelled = true
          if (typeof off === 'function') off()
          if (typeof offReset === 'function') offReset()
          window.removeEventListener('focus', refresh)
        }
      }, [sessionId, goalId, revision, phase, running])
      return activation?.sessionId === sessionId && activation.goalId === goalId && activation.revision === revision
        ? activation.value : undefined
    }

    function useNow(active) {
      const [now, setNow] = React.useState(() => Date.now())
      React.useEffect(() => {
        if (!active) return undefined
        let timer
        const sync = () => {
          clearInterval(timer)
          if (document.hidden) return
          setNow(Date.now())
          timer = setInterval(() => setNow(Date.now()), 1000)
        }
        sync()
        document.addEventListener('visibilitychange', sync)
        return () => {
          clearInterval(timer)
          document.removeEventListener('visibilitychange', sync)
        }
      }, [active])
      return now
    }

    /* ------------------------------------------------------------------ */
    /* Dock pill                                                           */
    /* ------------------------------------------------------------------ */

    function PersistentDock(props) {
      const { useProjection, useSession, sessionId, t, runCommand, readActivation, subscribeActivation } = props
      const goalProjection = useProjection('goal')
      const persistent = useProjection('persistent')
      const goal = goalProjection && goalProjection.goal ? goalProjection.goal : null
      const roundsStarted = goalProjection && typeof goalProjection.roundsStarted === 'number' ? goalProjection.roundsStarted : (goal && typeof goal.roundsStarted === 'number' ? goal.roundsStarted : 0)
      const createdAt = goalProjection && typeof goalProjection.createdAt === 'number' ? goalProjection.createdAt : null
      const running = useSession((snapshot) => snapshot.running)
      const activation = useGoalActivation(readActivation, subscribeActivation, sessionId, goal, running, props.subscribeReset)
      const armed = !!(goal && goal.phase === 'active' && activation === 'armed')
      const syncing = goal?.phase === 'active' && activation === undefined
      const persistentActive = !!(persistent && persistent.active === true && armed)
      const level = persistentActive ? 2 : (armed ? 1 : 0)
      const now = useNow(armed)

      const [busy, setBusy] = React.useState(false)
      const busyRef = React.useRef(false)
      const [error, setError] = React.useState(null)
      const [editing, setEditing] = React.useState(false)
      const [draft, setDraft] = React.useState('')
      const [clearedId, setClearedId] = React.useState(null)
      const goalId = goal ? goal.id : undefined

      React.useEffect(() => {
        setEditing(false)
        setError(null)
        setClearedId(null)
      }, [goalId])

      const run = async (line) => {
        if (busyRef.current) return false
        busyRef.current = true
        setBusy(true)
        setError(null)
        try {
          const outcome = await runCommand(line)
          if (!outcome || !outcome.ok) {
            setError(outcome && outcome.text ? outcome.text : t('error.generic'))
            return false
          }
          return true
        } catch (thrown) {
          setError(errorText(thrown))
          return false
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }

      if (!goal || goal.phase === 'complete' || goal.id === clearedId) return null

      const startedAt = persistent && typeof persistent.startedAt === 'number'
        ? persistent.startedAt
        : (createdAt !== null ? createdAt : Date.now())
      const budgetMs = persistent && typeof persistent.budgetSeconds === 'number'
        ? persistent.budgetSeconds * 1000
        : 86400000
      const remainingMs = startedAt + budgetMs - now
      const activeForClock = armed
      // Goal age has a fixed origin. The persistent budget has its own clock.
      const clockOrigin = createdAt ?? goal.createdAt ?? startedAt
      const elapsedMs = Math.max(0, now - clockOrigin)
      const clockLabel = activeForClock ? formatElapsed(elapsedMs, t) : null

      const saveEdit = async () => {
        const text = draft.trim()
        if (text === '') return
        if (text === goal.objective) { setEditing(false); return }
        const ok = await run('/persistent edit ' + text)
        if (ok) setEditing(false)
      }

      const toggle = () => {
        if (busyRef.current) return
        if (armed) void run('/persistent off')
        // A paused persistent goal (persistent.startedAt is set) must come back
        // as persistent, not silently downgrade to a standard goal. Only goals
        // that never ran under persistent policy resume as standard focus.
        else if (persistent && typeof persistent.startedAt === 'number') void run('/persistent resume')
        else void run('/persistent focus')
      }

      const clear = async () => {
        const id = goal.id
        const ok = await run('/persistent clear')
        if (ok) setClearedId(id)
      }

      const pill = editing
        ? h('div', { className: 'pm-pill', 'data-level': level, role: 'region', 'aria-label': t('dock.aria') },
            h('span', { className: 'pm-pill-glyph' }, h(InfinityGlyph, { size: 17 })),
            h('form', {
              className: 'pm-edit-row',
              onSubmit: (event) => { event.preventDefault(); void saveEdit() },
            },
              h('input', {
                className: 'pm-edit-input',
                type: 'text',
                value: draft,
                autoFocus: true,
                disabled: busy,
                'aria-label': t('objective.label'),
                placeholder: t('objective.placeholder'),
                onChange: (event) => setDraft(event.target.value),
                onKeyDown: (event) => { if (event.key === 'Escape') { event.preventDefault(); setEditing(false) } },
              }),
              h(ActionButton, { label: t('action.save'), disabled: busy || draft.trim() === '', onClick: () => { void saveEdit() } }, h(IconCheck)),
              h(ActionButton, { label: t('action.cancel'), disabled: busy, onClick: () => setEditing(false) }, h(IconClose))))
        : h('div', {
            className: 'pm-pill',
            'data-level': level,
            role: 'region',
            // Focusable so the keyboard can reveal the hover-only actions
            // (`.pm-pill:focus-within`): Tab lands on the pill, the buttons
            // appear, the next Tabs reach pause/edit/clear.
            tabIndex: 0,
            'aria-label': t('dock.aria'),
            title: goal.objective + '\n' + t('rounds.short', { done: roundsStarted, max: goal.maxGoalRounds }) + (persistentActive ? ' · ' + t('budget.tooltip', { time: remainingMs > 0 ? formatDuration(remainingMs) : t('remaining.elapsed') }) : ''),
          },
            h('span', { className: 'pm-pill-glyph' }, h(InfinityGlyph, { size: 17, muted: !armed })),
            h('span', { className: 'pm-pill-title' }, t(syncing ? 'pill.syncing' : goal.phase === 'blocked' ? 'pill.blocked' : !armed ? 'pill.paused' : persistentActive ? 'pill.persistent' : 'pill.focus')),
            clockLabel !== null ? h('span', { className: 'pm-pill-meta pm-pill-time' }, clockLabel) : null,
            h('div', { className: 'pm-actions' },
              h(ActionButton, { label: t(armed ? 'action.pause' : 'action.resume'), disabled: busy || syncing, onClick: toggle },
                armed ? h(IconPause) : h(IconPlay)),
              h(ActionButton, {
                label: t('action.edit'),
                disabled: busy,
                onClick: () => { setDraft(goal.objective); setError(null); setEditing(true) },
              }, h(IconEdit)),
              h(ActionButton, { label: t('action.clear'), disabled: busy, onClick: () => { void clear() } }, h(IconTrash))))

      const blockedTitle = goal.phase === 'blocked' && goal.blockedReason ? goal.blockedReason.message : undefined

      return h('div', { className: 'pm-dock', 'data-level': level, title: blockedTitle },
        pill,
        error !== null ? h('p', { className: 'pm-error', role: 'alert' }, error) : null)
    }

    /* ------------------------------------------------------------------ */
    /* Model seat: integrated reasoning-effort + persistent power card      */
    /* ------------------------------------------------------------------ */

    // Share in-flight catalog reads across seats and refresh expired entries
    // when a seat mounts or its card opens. No background polling is needed.
    const catalogShared = { value: null, promise: null, expiresAt: 0 }
    const CATALOG_TTL_MS = 60000

    function ModelSeat(props) {
      const { useProjection, useSession, sessionId, locked, t, useDocumentPortal } = props
      const goalProjection = useProjection('goal')
      const persistent = useProjection('persistent')
      const selectionProjection = useProjection('modelSelection')
      const nextChoice = useProjection('persistentNext')?.choice ?? null
      const running = useSession((snapshot) => snapshot.running)
      const goal = goalProjection && goalProjection.goal ? goalProjection.goal : null
      const activation = useGoalActivation(props.readActivation, props.subscribeActivation, sessionId, goal, running, props.subscribeReset)

      const portalFactory = typeof useDocumentPortal === 'function' ? useDocumentPortal : null
      const Portal = portalFactory ? portalFactory() : null

      const [open, setOpen] = React.useState(false)
      const [view, setView] = React.useState('slider')
      // Whether the card was opened from the keyboard (Enter/Space on the
      // trigger). Then the auto-focused thumb shows its focus ring; when it
      // was opened by a mouse click the ring stays hidden until the user
      // actually presses an arrow key.
      const [keyboardEntry, setKeyboardEntry] = React.useState(false)
      const [catalog, setCatalog] = React.useState(() => catalogShared.value
        ? { status: 'ready', value: catalogShared.value }
        : { status: 'loading', value: null })
      const [busy, setBusy] = React.useState(false)
      const busyRef = React.useRef(false)
      const [error, setError] = React.useState(null)
      const [preview, setPreview] = React.useState(null)
      const [optimistic, setOptimistic] = React.useState(null)
      const [pos, setPos] = React.useState(null)
      const rootRef = React.useRef(null)
      const cardRef = React.useRef(null)
      const triggerRef = React.useRef(null)
      const mountedRef = React.useRef(true)

      React.useEffect(() => {
        mountedRef.current = true
        return () => { mountedRef.current = false }
      }, [])

      const refreshCatalog = React.useCallback(() => {
        if (catalogShared.value && Date.now() < catalogShared.expiresAt) {
          setCatalog({ status: 'ready', value: catalogShared.value })
          return
        }
        if (!catalogShared.value) setCatalog({ status: 'loading', value: null })
        if (!catalogShared.promise) {
          catalogShared.promise = Promise.resolve()
            .then(() => props.loadCatalog())
            .then((res) => {
              if (!res || !res.ok) throw new Error(res && res.error ? res.error.message : 'catalog failed')
              catalogShared.value = res.value
              catalogShared.expiresAt = Date.now() + CATALOG_TTL_MS
              return res.value
            })
            .finally(() => { catalogShared.promise = null })
        }
        catalogShared.promise.then((value) => {
          if (mountedRef.current) setCatalog({ status: 'ready', value })
        }, (thrown) => {
          if (mountedRef.current) setCatalog({ status: 'error', value: catalogShared.value, error: errorText(thrown) })
        })
      }, [])

      React.useEffect(() => { refreshCatalog() }, [refreshCatalog])

      // Anchor the portaled card above the trigger, right-aligned (Codex).
      React.useLayoutEffect(() => {
        if (!open) return undefined
        const update = () => {
          const el = triggerRef.current
          if (!el) return
          const rect = el.getBoundingClientRect()
          const card = cardRef.current?.getBoundingClientRect()
          const right = clamp(window.innerWidth - rect.right, 8, Math.max(8, window.innerWidth - (card?.width ?? 256) - 8))
          const bottom = clamp(window.innerHeight - rect.top + 8, 8, Math.max(8, window.innerHeight - (card?.height ?? 0) - 8))
          setPos((previous) => {
            if (previous?.right === right && previous?.bottom === bottom) return previous
            return { right, bottom }
          })
        }
        update()
        window.addEventListener('resize', update)
        window.addEventListener('scroll', update, true)
        const observer = new ResizeObserver(update)
        if (cardRef.current) observer.observe(cardRef.current)
        return () => {
          window.removeEventListener('resize', update)
          window.removeEventListener('scroll', update, true)
          observer.disconnect()
        }
      }, [open])

      const close = React.useCallback((restoreFocus = true) => {
        setPreview(null)
        setOpen(false)
        setView('slider')
        setError(null)
        const el = triggerRef.current
        if (el && restoreFocus) window.requestAnimationFrame(() => { if (el.isConnected) el.focus({ preventScroll: true }) })
      }, [])

      // Outside click + Escape dismiss the card.
      React.useEffect(() => {
        if (!open) return undefined
        const onDown = (event) => {
          const target = event.target
          if (target && rootRef.current && rootRef.current.contains(target)) return
          if (target && cardRef.current && cardRef.current.contains(target)) return
          close(false)
        }
        const onKey = (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          event.stopPropagation()
          close()
        }
        document.addEventListener('pointerdown', onDown, true)
        document.addEventListener('keydown', onKey, true)
        return () => {
          document.removeEventListener('pointerdown', onDown, true)
          document.removeEventListener('keydown', onKey, true)
        }
      }, [open, close])

      // Move focus into the card: the slider thumb, or the checked model row.
      React.useEffect(() => {
        if (!open) return
        const card = cardRef.current
        if (!card) return
        if (view === 'models') {
          const checked = card.querySelector('[data-pm-model][aria-checked="true"]') || card.querySelector('[data-pm-model]')
          if (checked) checked.focus({ preventScroll: true })
          else card.focus({ preventScroll: true })
          return
        }
        const thumb = card.querySelector('.pm-rs-thumb')
        if (thumb) thumb.focus({ preventScroll: true })
        else card.focus({ preventScroll: true })
      }, [open, view, catalog.status])

      /* ---- derived data ---- */
      const armed = !!(goal && goal.phase === 'active' && activation === 'armed')
      const persistentActive = !!(persistent && persistent.active === true && armed)
      // Armed with no open goal: the next message sent in the composer becomes
      // the objective. The slider already reads as ∞ while waiting.
      const waiting = !!(persistent && persistent.waiting === true && !persistentActive)
      const catalogValue = catalog.value
      const proj = selectionProjection
      const current = nextChoice?.model || (proj && (proj.next || proj.lastUsed)) || (catalogValue && catalogValue.default) || null

      let currentGroup = null
      let currentModel = null
      if (current && catalogValue && Array.isArray(catalogValue.groups)) {
        for (const group of catalogValue.groups) {
          if (group.id !== current.provider) continue
          const found = group.models.find((m) => m.id === current.model)
          if (found) { currentGroup = group; currentModel = found; break }
        }
      }
      const efforts = currentModel && currentModel.reasoning && Array.isArray(currentModel.reasoning.efforts)
        ? currentModel.reasoning.efforts
        : []
      const effectiveEffort = current
        ? (current.reasoningEffort || (currentModel && currentModel.reasoning && currentModel.reasoning.defaultEffort) || (efforts[0] ? efforts[0].id : undefined))
        : undefined
      const effortIndex = Math.max(0, efforts.findIndex((level) => level.id === effectiveEffort))
      const effortName = (() => {
        if (effectiveEffort === undefined) return t('seat.default')
        const found = efforts.find((level) => level.id === effectiveEffort)
        return found ? effortLabel(found, t) : effectiveEffort
      })()
      // During the hold the header shows progress, while the chip stays at
      // the last effort. Only a completed gesture can commit persistent mode.
      const selectedPersistent = nextChoice ? nextChoice.mode === 'persistent' : persistentActive || waiting
      const actual = selectedPersistent ? efforts.length : effortIndex
      const sliderValue = optimistic ?? actual
      const holding = preview === HOLDING
      const visible = holding ? efforts.length - 1 : preview ?? sliderValue
      const infinityView = efforts.length === 0 ? selectedPersistent : visible === efforts.length
      const title = holding || infinityView ? t('seat.persistent')
        : preview === null && optimistic === null ? effortName : effortLabel(efforts[visible], t)

      React.useEffect(() => {
        if (optimistic === null || busy) return
        if (actual === optimistic || error !== null) {
          setOptimistic(null)
          return
        }
        const timer = setTimeout(() => setOptimistic(null), 1500)
        return () => clearTimeout(timer)
      }, [actual, optimistic, busy, error])

      React.useLayoutEffect(() => {
        setPreview(null)
        setOptimistic(null)
      }, [sessionId, current?.provider, current?.model])

      const titleMode = holding ? HOLDING : infinityView ? 'infinity' : 'effort'
      const modelName = currentModel?.name || current?.model || ''

      /* ---- actions ---- */
      const failText = (outcome) => {
        if (outcome && outcome.text) return outcome.text
        return t('error.generic')
      }

      const stageSelection = async (choice) => {
        const outcome = await props.runCommand('/persistent next ' + JSON.stringify(choice))
        if (!outcome?.ok) { setError(failText(outcome)); return false }
        return true
      }

      const leavePersistent = async () => {
        if (efforts.length) { await commit(effortIndex); return }
        if (busyRef.current || locked || !current) return
        busyRef.current = true
        setBusy(true)
        setError(null)
        try { await stageSelection({ mode: 'normal', model: { provider: current.provider, model: current.model } }) }
        catch (thrown) { setError(errorText(thrown)) }
        finally { busyRef.current = false; setBusy(false) }
      }

      const commit = async (next) => {
        if (busyRef.current || locked || !current) return
        const mode = next >= efforts.length ? 'persistent' : 'normal'
        if (mode === 'persistent' && selectedPersistent) return
        const effort = efforts[next]
        if (mode === 'normal' && !effort && efforts.length) return
        setError(null)
        setOptimistic(next)
        busyRef.current = true
        setBusy(true)
        try {
          const model = { provider: current.provider, model: current.model }
          if (mode === 'normal' && effort) model.reasoningEffort = effort.id
          else if (current.reasoningEffort !== undefined) model.reasoningEffort = current.reasoningEffort
          await stageSelection({ mode, model })
        } catch (thrown) {
          setError(errorText(thrown))
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }

      const chooseModel = async (group, model) => {
        if (busyRef.current || locked) return
        setError(null)
        if (current && current.provider === group.id && current.model === model.id) { setView('slider'); return }
        busyRef.current = true
        setBusy(true)
        try {
          // Carry the current reasoning effort across when the target model
          // offers the same level (e.g. xhigh → xhigh); otherwise use the
          // model's own default (or the provider default when it has none).
          const nextEfforts = model.reasoning && Array.isArray(model.reasoning.efforts) ? model.reasoning.efforts : []
          let carryEffort
          if (nextEfforts.length > 0) {
            if (current && current.reasoningEffort && nextEfforts.some((level) => level.id === current.reasoningEffort)) {
              carryEffort = current.reasoningEffort
            } else if (model.reasoning.defaultEffort !== undefined) {
              carryEffort = model.reasoning.defaultEffort
            }
          }
          const selection = { provider: group.id, model: model.id }
          if (carryEffort !== undefined) selection.reasoningEffort = carryEffort
          if (!await stageSelection({ mode: selectedPersistent ? 'persistent' : 'normal', model: selection })) return
          setView('slider')
        } catch (thrown) {
          setError(errorText(thrown))
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }

      const toggleOpen = (event) => {
        if (open) { close(); return }
        // A click with detail === 0 comes from Enter/Space on the trigger.
        setKeyboardEntry(!!(event && event.detail === 0))
        setView('slider')
        setError(null)
        setOpen(true)
        refreshCatalog()
      }

      /* ---- trigger ---- */
      const loading = catalog.status === 'loading' && !catalogValue
      const triggerLabel = loading ? t('seat.loading') : (currentModel ? modelName : (catalog.status === 'error' ? t('seat.aria') : t('seat.default')))
      const triggerEffort = !loading && currentModel && (efforts.length > 0 || infinityView)
        ? holding ? effortLabel(efforts[visible], t) : title
        : undefined
      const triggerAria = loading
        ? t('seat.loading')
        : currentModel
          ? (triggerEffort ? t('seat.ariaEffort', { model: modelName, effort: triggerEffort }) : modelName)
          : t('seat.aria')

      const trigger = h('button', {
        ref: triggerRef,
        type: 'button',
        className: 'pm-seat-trigger',
        'data-open': open ? 'true' : 'false',
        'aria-label': triggerAria,
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'aria-busy': busy,
        title: triggerLabel + (triggerEffort ? ' · ' + triggerEffort : '') + (nextChoice ? '\n' + t('seat.nextMessage') : ''),
        disabled: !!locked,
        onClick: toggleOpen,
      },
        h('span', { className: 'pm-seat-trigger-label' }, triggerLabel),
        triggerEffort ? h('span', { className: 'pm-seat-trigger-effort', 'data-persistent': infinityView }, triggerEffort) : null,
        h(IconChevronDown, { className: 'pm-seat-trigger-chev' }))

      /* ---- card: reasoning view ---- */
      let sliderArea = null
      if (catalog.status === 'error' && !catalogValue) {
        sliderArea = h('div', { className: 'pm-seat-note', 'data-error': 'true', role: 'alert' },
          t('seat.loadError'),
          h('button', { type: 'button', className: 'pm-seat-retry', onClick: refreshCatalog }, t('seat.retry')))
      } else if (loading) {
        sliderArea = h('div', { className: 'pm-seat-note', role: 'status' }, t('seat.loading'))
      } else if (!currentModel) {
        sliderArea = h('div', { className: 'pm-seat-note', role: 'status' }, catalogValue ? t('seat.noModels') : t('seat.loading'))
      } else if (efforts.length === 0) {
        sliderArea = h('div', { className: 'pm-seat-note' },
          t('seat.noEfforts'),
          h('button', {
            type: 'button', className: 'pm-seat-retry', disabled: busy || !!locked,
            'aria-label': t(infinityView ? 'seat.toNormal' : 'seat.toInfinity'),
            onClick: () => { void (infinityView ? leavePersistent() : commit(0)) },
          }, t(infinityView ? 'seat.toNormal' : 'seat.toInfinity')))
      } else {
        sliderArea = h(ReasoningSlider, {
          levels: efforts,
          key: JSON.stringify([sessionId, current.provider, current.model]),
          value: sliderValue,
          preview,
          onPreview: setPreview,
          pending: busy,
          disabled: !!locked,
          onChange: (next) => { void commit(next) },
          keyboardEntry,
          t,
        })
      }

      const header = h('div', { className: 'pm-seat-head' },
        holding || (infinityView && preview === null)
          ? h(React.Fragment, null,
              h('h3', { className: 'pm-seat-title', 'data-mode': titleMode, title }, h('span', { key: title }, title)),
              h('div', { className: 'pm-seat-subline' },
                h('span', { className: 'pm-seat-sub', role: 'status' }, t(holding ? 'seat.hold' : nextChoice ? 'seat.nextMessage' : waiting ? 'seat.waitingSub' : 'seat.persistentSub'))))
          : h('div', { className: 'pm-seat-subline' },
              h('button', {
                type: 'button',
                className: 'pm-seat-model',
                disabled: busy || !!locked,
                'aria-label': t('seat.switchModel', { model: modelName }),
                title: modelName,
                onClick: () => { setError(null); setView('models') },
              },
                h('span', { className: 'pm-seat-title', 'data-mode': titleMode, title }, h('span', { key: title }, title)),
                h('span', { className: 'pm-seat-model-meta' },
                  h('span', { className: 'pm-seat-model-name', 'data-long': modelName.length > 32 }, modelName),
                  h(IconChevronRight, { className: 'pm-seat-model-chev' })))))

      const reasoningView = h('div', { className: 'pm-seat-body' },
        header,
        h('div', { className: 'pm-seat-slider' }, sliderArea),
        nextChoice && !infinityView ? h('div', { className: 'pm-seat-note', role: 'status' }, t('seat.nextMessage')) : null,
        error !== null ? h('div', { className: 'pm-seat-note', 'data-error': 'true', role: 'alert' }, error) : null,
        locked ? h('div', { className: 'pm-seat-note' }, t('seat.locked')) : null)

      /* ---- card: model list view ---- */
      let listBody = null
      if (catalog.status === 'error' && !catalogValue) {
        listBody = h('div', { className: 'pm-seat-note', 'data-error': 'true', role: 'alert' },
          t('seat.loadError'),
          h('button', { type: 'button', className: 'pm-seat-retry', onClick: refreshCatalog }, t('seat.retry')))
      } else if (loading || !catalogValue) {
        listBody = h('div', { className: 'pm-seat-note', role: 'status' }, t('seat.loading'))
      } else {
        const groups = catalogValue.groups.filter((group) => group.models.length > 0)
        listBody = groups.length === 0
          ? h('div', { className: 'pm-seat-note', role: 'status' }, t('seat.noModels'))
          : h('div', {
              className: 'pm-seat-groups', role: 'menu', 'aria-label': t('seat.models'),
              onKeyDown: (event) => {
                if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
                const items = [...event.currentTarget.querySelectorAll('[data-pm-model]:not(:disabled)')]
                if (items.length === 0) return
                const index = items.indexOf(document.activeElement)
                const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1
                  : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length
                event.preventDefault()
                items[next].focus({ preventScroll: true })
                items[next].scrollIntoView?.({ block: 'nearest' })
              },
            },
              groups.map((group) => h('div', { className: 'pm-seat-group', key: group.id },
                h('div', { className: 'pm-seat-group-name' }, group.name || group.id),
                group.models.map((model) => {
                  const selected = !!(current && current.provider === group.id && current.model === model.id)
                  return h('button', {
                    key: group.id + '/' + model.id,
                    type: 'button',
                    role: 'menuitemradio',
                    'aria-checked': selected,
                    'data-pm-model': '',
                    className: 'pm-seat-model-row',
                    title: model.name,
                    disabled: busy || !!locked,
                    onClick: () => { void chooseModel(group, model) },
                  },
                    h('span', { className: 'pm-seat-model-row-name' }, model.name),
                    selected ? h(IconCheck) : null)
                }))))
      }
      const modelsView = h('div', { className: 'pm-seat-body' },
        h('div', { className: 'pm-seat-list-head' },
          h('button', {
            type: 'button',
            className: 'pm-seat-back',
            'aria-label': t('seat.back'),
            title: t('seat.back'),
            onClick: () => { setError(null); setView('slider') },
          }, h(IconChevronLeft)),
          h('span', { className: 'pm-seat-list-title' }, t('seat.models'))),
        listBody,
        error !== null ? h('div', { className: 'pm-seat-note', 'data-error': 'true', role: 'alert' }, error) : null,
        locked ? h('div', { className: 'pm-seat-note' }, t('seat.locked')) : null)

      const card = open
        ? h('div', {
            ref: cardRef,
            className: 'pm-seat-card',
            role: 'dialog',
            'aria-label': view === 'models' ? t('seat.models') : t('seat.card'),
            'aria-busy': busy,
            tabIndex: -1,
            style: pos
              ? { position: 'fixed', right: pos.right + 'px', bottom: pos.bottom + 'px', zIndex: 1200 }
              : { position: 'fixed', right: '8px', bottom: '8px', zIndex: 1200 },
          }, view === 'models' ? modelsView : reasoningView)
        : null

      return h('div', { className: 'pm-seat', ref: rootRef },
        trigger,
        card ? (Portal ? h(Portal, null, card) : card) : null)
    }

    /* ------------------------------------------------------------------ */
    /* Plugin entry                                                        */
    /* ------------------------------------------------------------------ */

    const PERSISTENT_EFFORTS = ['high', 'xhigh', 'max']
    const PERSISTENT_EFFORT_ORDER = ['high', 'xhigh', 'extra_high', 'max', 'u', 'ultra']
    const isPersistentEffort = (value) => typeof value === 'string' && value.trim().length > 0
      && !['keep', 'default', 'on', 'off', 'none', 'minimal', 'low', 'medium', 'light'].includes(value.trim().toLowerCase())
    const persistentEffort = (value) => isPersistentEffort(value) ? value.trim() : 'xhigh'

    function PersistentSettings({ form, loadCatalog, t }) {
      const subscribe = React.useCallback((listener) => form.subscribe(listener), [form])
      const read = React.useCallback(() => form.getSnapshot(), [form])
      const state = React.useSyncExternalStore(subscribe, read, read)
      const [catalogEfforts, setCatalogEfforts] = React.useState([])
      React.useEffect(() => {
        let active = true
        setCatalogEfforts([])
        if (typeof loadCatalog === 'function') {
          // Catalog discovery enriches the choices. Saved IDs stay selectable
          // even if their provider is temporarily unavailable.
          Promise.resolve().then(() => loadCatalog()).then((result) => {
            if (!active || !result?.ok) return
            const ids = (result.value?.groups ?? []).flatMap((group) =>
              (group.models ?? []).flatMap((model) => (model.reasoning?.efforts ?? []).map((effort) => effort.id)))
            setCatalogEfforts([...new Set(ids.filter(isPersistentEffort).map((id) => id.trim()))])
          }).catch(() => { /* Common and saved IDs remain available offline. */ })
        }
        return () => { active = false }
      }, [loadCatalog])
      const [draft, setDraft] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [feedback, setFeedback] = React.useState(null)
      const busyRef = React.useRef(false)
      const id = React.useId()
      const copy = {
        title: 'settings.title', effort: 'settings.effort', hint: 'settings.hint',
        save: 'settings.save', reset: 'settings.reset', saved: 'settings.saved',
        saving: 'settings.saving', failed: 'settings.failed', loading: 'settings.loading',
        unavailable: 'settings.unavailable', readOnly: 'settings.readOnly',
      }
      const label = (key) => t(copy[key])
      const ready = state.status === 'ready'
      const locked = !ready || !state.writable || busy
      const current = persistentEffort(state.value?.reasoningEffort)
      const value = draft?.value ?? current
      const rank = (effort) => {
        const index = PERSISTENT_EFFORT_ORDER.indexOf(effort)
        return index < 0 ? PERSISTENT_EFFORT_ORDER.length : index
      }
      const efforts = [...new Set([...PERSISTENT_EFFORTS, ...catalogEfforts, current, value])]
        .sort((a, b) => rank(a) - rank(b))
      const change = (event) => {
        setDraft({ value: event.target.value, revision: state.revision })
        setFeedback(null)
      }
      const save = async (reset = false) => {
        if (busyRef.current || locked || (!reset && draft === null)) return
        busyRef.current = true
        setBusy(true)
        setFeedback(null)
        try {
          const ok = await form.mutate([{ op: 'set', path: ['reasoningEffort'], value: reset ? 'xhigh' : value }],
            reset ? state.revision : draft.revision)
          if (!ok) {
            // Keep the user's choice after a conflict. A second explicit save
            // uses the recovered revision after the user reviews the error.
            setDraft((previous) => previous && { ...previous, revision: form.getSnapshot().revision })
            setFeedback({ error: true, text: label('failed') })
            return
          }
          setDraft(null)
          setFeedback({ text: label('saved') })
        } catch (error) {
          setFeedback({ error: true, text: errorText(error) })
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }
      return h('div', { className: 'pm-settings', 'aria-busy': busy },
        h('h3', null, label('title')),
        h('p', { id: id + '-hint', className: 'pm-settings-hint' }, label('hint')),
        !ready ? h('p', { role: 'status' }, label(state.status === 'unavailable' ? 'unavailable' : 'loading')) : null,
        ready && !state.writable ? h('p', { role: 'status' }, label('readOnly')) : null,
        h('div', { className: 'pm-settings-field' },
          h('label', { htmlFor: id }, label('effort')),
          h('select', { id, value, disabled: locked, onChange: change, 'aria-describedby': id + '-hint' },
            efforts.map((effort) => h('option', { key: effort, value: effort }, effort)))),
        h('div', { className: 'pm-settings-actions' },
          h('button', { type: 'button', disabled: locked || draft === null || value === current, onClick: () => { void save() } }, label(busy ? 'saving' : 'save')),
          h('button', { type: 'button', disabled: locked, onClick: () => { void save(true) } }, label('reset'))),
        feedback ? h('p', { role: feedback.error ? 'alert' : 'status' }, feedback.text) : null)
    }

    function internalReceipt(text) {
      if (typeof text !== 'string') return null
      try {
        const value = JSON.parse(text)
        if (value?.kind === 'persistent-next/v1' && ['persistent', 'normal'].includes(value.choice?.mode)
          && typeof value.choice.model?.provider === 'string' && typeof value.choice.model?.model === 'string') return value
        if (['persistent-next-error/v1', 'persistent-next-apply/v1'].includes(value?.kind)
          && typeof value.message === 'string') return value
      } catch { /* Ordinary command text belongs to the native renderer. */ }
      return null
    }

    return {
      inject: ['slots', 'locale', 'uiConversation', 'remote', 'remote.commands', 'remote.goals', 'remote.models', 'remote.session', 'sessions', 'configForms'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'persistent-mode: dictionaries')

        // Keep internal preference commands in the durable log, while claiming
        // only their Chat presentation through the supported Conversation API.
        // Returning no node also prevents empty command cards and row spacing.
        // Match each event independently so reloads and partial history agree.
        ctx.uiConversation.events.register({
          kind: 'persistent-mode-internal-command', target: 'chat',
          match(event) {
            const data = event.data
            const internalRun = event.type === 'command/run' && data?.name === 'persistent'
              && /^(?:next\s+|_apply-next\s+\S+\s+(?:persistent|normal)$)/i.test(String(data.args ?? '').trim())
            const internalDone = event.type === 'command/done' && internalReceipt(data?.text) !== null
            return internalRun || internalDone ? { id: String(data.commandId), role: 'start', exclusive: true } : null
          },
          start: () => null,
          update: () => null,
          buildViewNode: () => null,
        })

        ctx.effect(() => {
          if (typeof document === 'undefined') return undefined
          const el = document.createElement('style')
          el.setAttribute('data-dsh-persistent-mode', '')
          el.textContent = CSS
          document.head.appendChild(el)
          return () => { el.remove() }
        }, 'persistent-mode: stylesheet')

        // The bundle detail page renders this slot between its README and
        // component list. Use DSH's durable config form and revision checks.
        ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: '@local/dsh-persistent-mode',
          locale: NS,
          inject: () => ({ form: ctx.configForms.get('persistent-mode'), loadCatalog: () => ctx.remote.models.catalog() }),
        }, PersistentSettings))

        const execute = async (sessionId, line) => {
          try {
            const result = await ctx.remote.commands.execute(sessionId, line, [])
            if (!result || !result.ok) {
              return { ok: false, text: result && result.error ? result.error.message : 'command failed' }
            }
            if (result.value === undefined) return { ok: false, unknown: true, text: 'unknown command: ' + line }
            const outcome = result.value.result
            const receipt = internalReceipt(outcome.text)
            return { ok: outcome.kind === 'success', text: receipt ? receipt.message ?? receipt.note ?? '' : outcome.text || '' }
          } catch (thrown) {
            return { ok: false, text: errorText(thrown) }
          }
        }

        const activationInject = (sessionId) => ({
          runCommand: (line) => execute(sessionId, line),
          readActivation: () => ctx.remote.goals.get(sessionId),
          subscribeActivation: (listener) => ctx.remote.$on('goal/activation-changed', (event) => {
            if (event && event.sessionId === sessionId) listener(event.goal)
          }),
          subscribeReset: (listener) => ctx.on('connection/reset', listener),
        })

        ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
          name: 'conversation.input.dock',
          id: 'goal',
          order: 10,
          priority: -10,
          locale: NS,
          inject: activationInject,
        }, (props) => h(PersistentDock, { ...props, key: props.sessionId })))

        // Shadow the stock composer model seat (priority 0) with the merged
        // reasoning-effort + persistent power card. No children are declared
        // here: the slot's children are owned by the stock registration.
        ctx.slots.inject('conversation.input.model', () => ctx.slots.register({
          name: 'conversation.input.model',
          priority: -10,
          locale: NS,
          inject: (sessionId) => ({
            ...activationInject(sessionId),
            loadCatalog: () => ctx.remote.models.catalog(),
          }),
        }, (props) => h(ModelSeat, { ...props, key: props.sessionId })))
      },
    }
  },
})
