/**
 * The lab screen's stylesheet (see lab-html.ts). Sizes and colours are those of
 * the approved drawing, in every VS Code theme. The page that uses it loads
 * Manrope and holds `<div id="app">`.
 */
export const LAB_CSS = `
*{box-sizing:border-box;scrollbar-width:thin;scrollbar-color:#4a4a50 transparent}
[hidden]{display:none!important}
:root{--text:#f4f4f5;--sec:#d8d8dc;--muted:#a4a4aa;--panel:#111113;--card:#1d1d20;--quiet:#29292d;--sel:#303034;--line:#2a2a2e;--pass:#34c38f;--fail:#ff5a5f;--now:#f1be4b;--hint:#2cc4c9;--lab:#5bb4f0;--mono:"Cascadia Code",Consolas,Menlo,"DejaVu Sans Mono",monospace;color-scheme:dark}
html,body{height:100%;margin:0;padding:0}
body{display:flex;flex-direction:column;overflow:hidden;background:#0b0b0d;color:var(--text);font:400 16px/1.55 Manrope,"Segoe UI",system-ui,sans-serif}
#app{flex:1;min-height:0;display:flex;flex-direction:column}
button{font:inherit;color:inherit;border:0;cursor:pointer}
button:disabled{cursor:default;opacity:.45}
[aria-busy]{cursor:progress;opacity:.6}
:focus-visible{outline:2px solid #f4f4f5;outline-offset:2px}
h1,h2,h3,p,ul,ol,dl,dd{margin:0;padding:0}
svg{flex:none;display:block}
code{font:500 14px var(--mono);color:var(--text);background:var(--quiet);border-radius:5px;padding:2px 6px;overflow-wrap:anywhere;-webkit-box-decoration-break:clone;box-decoration-break:clone}

.btn{min-height:46px;padding:0 18px;border-radius:10px;background:var(--quiet);color:var(--text);font-weight:700;display:flex;align-items:center;justify-content:center;gap:10px;white-space:nowrap}
.btn:hover:not(:disabled){background:#3a3a40}
.btn.icon{min-width:44px;min-height:44px;padding:0 13px}
.btn.tall{min-height:62px;border-radius:12px;font-size:17px}
.big{flex:1;min-width:0;min-height:62px;padding:8px 14px;border-radius:12px;background:#f4f4f5;color:#171719;font-weight:800;font-size:20px;line-height:1.2;display:flex;align-items:center;justify-content:center;gap:12px;overflow-wrap:anywhere}
.big:hover:not(:disabled){background:#fff}
.big small{font-size:14px;font-weight:600;color:#55555c;white-space:nowrap}
.big.next{font-size:18px}
.link{min-height:44px;padding:0;background:none;color:var(--lab);font-weight:700;align-self:flex-start;text-align:left}
.link:hover{text-decoration:underline}

.head{flex:none;display:flex;align-items:center;gap:14px;padding:12px 16px}
.head>div{flex:1;min-width:0}
.head h1{font-size:21px;line-height:1.2;letter-spacing:-.02em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.head p{font-size:15px;font-weight:600;color:var(--muted)}
.head nav{display:flex;gap:6px}
.tip{display:flex;align-items:center;gap:12px;margin-top:18px;padding:6px 6px 6px 14px;border-radius:14px;background:var(--card);color:var(--sec)}
.tip p{flex:1;min-width:0}
.tip .btn.icon{background:none}

#stack{flex:1;min-height:0;overflow:auto;display:flex;flex-direction:column;padding:0 12px 12px}
.box{min-height:110px;background:var(--panel);border:1px solid var(--line);border-radius:14px;display:flex;flex-direction:column;overflow:hidden}
/* The same before and after a run, so Run never moves. */
#top,#low{flex:.5 1 0}
/* Try it needs its boxes and the reply in sight at once. */
:has([data-tab=server][aria-pressed=true])>#top{flex-grow:.8}
:has([data-tab=server][aria-pressed=true])>#low{flex-grow:.2}
.sash{flex:none;height:12px;cursor:row-resize;touch-action:none}
.sash:hover,.sash:focus-visible{background:#6b6b73;outline:0}
.run{flex:none;display:flex;gap:10px;margin-bottom:12px}
.alldone{flex:1;min-width:0;min-height:62px;display:flex;align-items:center;justify-content:center;gap:12px;font-size:18px;font-weight:700}
.tabs{flex:none;display:flex;gap:2px;padding:0 12px;border-bottom:1px solid var(--line);overflow:auto hidden;scrollbar-width:none}
.tabs button{min-height:48px;padding:3px 12px 0;background:none;border-bottom:3px solid transparent;color:var(--muted);font-weight:700;white-space:nowrap}
.tabs button:hover{color:#fff}
.tabs .marked{position:relative}
.tabs .marked::after{content:"";position:absolute;top:9px;right:3px;width:8px;height:8px;border-radius:50%;background:var(--lab)}
.tabs [aria-pressed=true]{color:#fff;border-bottom-color:#f4f4f5}
.tabs button:focus-visible{outline-offset:-3px}
.scroll{flex:1;min-height:0;overflow:auto;padding:20px}

.col{display:flex;flex-direction:column;gap:14px}
.sec,.note{color:var(--sec)}
h2.t{font-size:25px;line-height:1.25;letter-spacing:-.02em}
.task{gap:16px}
.task p{font-size:17px;line-height:1.7;color:var(--sec);overflow-wrap:anywhere}
.task ul,.task ol{padding-left:22px;display:flex;flex-direction:column;gap:10px;color:var(--sec);overflow-wrap:anywhere}
.task h3{font-size:17px}
.task li{font-size:17px;line-height:1.7}
.cases{width:100%;border-spacing:0;border:1px solid var(--line);border-radius:12px;font-size:16px}
.cases th,.cases td{padding:12px;text-align:left;vertical-align:baseline;line-height:1.7}
.cases tr+tr>*,.cases tbody tr>*{border-top:1px solid var(--line)}
.cases tbody:first-child tr:first-child>*{border-top:0}
.cases thead>tr>*{padding-block:8px;font-weight:600;font-size:15px;color:var(--muted)}
.cases tbody th{font-weight:700;color:var(--text);white-space:nowrap}
.cases th code{background:none;padding:0;font-size:15px;font-weight:700}
.cases td{color:var(--muted)}
.cases td code{font-size:14px}
.out{font:500 14px/1.6 var(--mono);background:var(--card);border-radius:9px;padding:10px 14px;overflow-wrap:anywhere;white-space:pre-wrap}

.card{background:var(--card);border-radius:14px;padding:16px 18px 18px;display:flex;flex-direction:column;gap:14px;flex:none}
.card .out{background:#0d0d0f}
.name{display:flex;align-items:center;gap:12px;font-size:18px;font-weight:700;line-height:1.35}
.name span,.card p,.more p{min-width:0;overflow-wrap:anywhere}
.look{display:flex;flex-direction:column;gap:12px;color:var(--sec)}
.look .btn{align-self:flex-start}
.look p{overflow-wrap:anywhere}
.vals{display:flex;flex-direction:column;gap:8px}
.vals>div{display:grid;grid-template-columns:104px minmax(0,1fr);gap:0 14px;align-items:baseline}
.vals dt{font-size:15px;color:var(--muted)}
.vals dd{font:500 15px/1.6 var(--mono);white-space:pre-wrap;overflow-wrap:anywhere}
.tall>div{display:block}
.tall.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 20px}
.vals.two>:nth-child(3){grid-column:span 2}
.ln{min-height:1.6em}
.out .ln{padding:0 14px}
.key{color:#9ecbf0}
.want .x,.want .x .key{color:#7eeac0}
.got .x,.got .x .key{color:#ffb0b2}
.acts{display:flex;gap:10px;flex-wrap:wrap}
.acts>.btn{max-width:100%;white-space:normal;text-align:center;padding-block:8px}
.acts>.btn span{min-width:0;overflow-wrap:anywhere}
.checks{display:flex;flex-direction:column;gap:2px}
.checks.two{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:26px}
.busy .dot{animation:soft 1s ease-in-out infinite alternate}
@keyframes soft{to{color:#8a8a91}}
@media(prefers-reduced-motion:reduce){.busy .dot{animation:none}}
.chk{width:calc(100% + 16px);min-height:46px;margin:0 -8px;padding:6px 8px;border-radius:10px;background:none;text-align:left;display:flex;align-items:center;gap:12px;color:var(--sec);font-weight:500;line-height:1.35}
.chk>span{flex:1;min-width:0;overflow-wrap:anywhere}
button.chk:hover{background:var(--card);color:#fff}
[data-pick][aria-pressed=true],[data-pick][aria-pressed=true]:hover{background:var(--sel);color:#fff}
.fold{color:var(--muted)}
.chk.wait{color:var(--muted)}
.more{padding:2px 0 14px 36px;display:flex;flex-direction:column;gap:8px;color:var(--sec)}
.more .btn{align-self:flex-start}
.caret{color:#85858c}
[aria-expanded=true] .caret{transform:rotate(90deg)}
.won{display:flex;align-items:center;gap:14px}
.pass{color:var(--pass)}
.fail{color:var(--fail)}
.dot{color:#4a4a50}
.now{color:var(--now)}
.hint{color:var(--hint)}

.empty{flex:1;overflow:auto;display:flex;flex-direction:column;align-items:center;justify-content:safe center;gap:18px;padding:24px;text-align:center}
.empty p{color:var(--sec)}
.empty .big{flex:none;max-width:100%}
.why{flex:none;margin:-4px 0 12px;overflow-wrap:anywhere}
.err{color:#ff8a8d;overflow-wrap:anywhere}
.pre{white-space:pre-wrap;overflow-wrap:anywhere}
.hint-card{flex-direction:row}
.hint-card>div{min-width:0}
.locked{min-height:46px;display:flex;align-items:center;gap:14px;color:var(--muted)}
.locked svg{color:#8a8a91}
.chk.try{min-height:60px}
.try b{display:block;color:var(--text)}
.try small{display:block;font-size:15px;color:var(--muted)}
.try em{font-style:normal;white-space:nowrap}
.btn.white{background:#f4f4f5;color:#171719}
.btn.white:hover:not(:disabled){background:#fff}
.f{font-weight:700;display:flex;flex-direction:column;gap:8px}
.i{border:1px solid #6b6b73;border-radius:10px;background:#0d0d0f;color:var(--text);font:500 15px/1.5 var(--mono);padding:10px 14px;min-height:46px;min-width:0}
textarea.i{resize:vertical;flex:none}
.i.words{font:500 16px/1.5 Manrope,"Segoe UI",sans-serif;min-height:120px;flex:none}
.i::placeholder{color:#85858c}
.ways{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.way{min-height:62px;padding:8px 14px;border-radius:10px;border:2px solid transparent;background:var(--quiet);text-align:left;line-height:1.35}
.way b,.way small{display:block}
.way small{font-size:14px;color:var(--sec)}
.way:hover{background:#3a3a40}
.way[aria-pressed=true]{background:var(--sel);border-color:#f4f4f5}
.card>p.sec{font-size:15px}
[data-pane=server] h3{font-size:16px}
.printed{margin-top:8px;max-height:16em;overflow:auto}
.status{display:flex;align-items:baseline;gap:12px;font-size:18px}
.status span{font-size:14px;color:var(--muted)}
#reply{max-height:20em;overflow:auto;padding:10px 0}
#reply:not(:has(.ln)){padding:10px 14px}
.i.words#askText{min-height:150px}
#askPage{padding:4px 20px 28px}
#askPage h3{font-size:16px;margin-top:10px}
.tick{display:flex;align-items:center;gap:14px;min-height:44px;cursor:pointer}
.tick input{flex:none;width:22px;height:22px;margin:0;accent-color:#f4f4f5}
.tick b,.tick small{display:block;overflow-wrap:anywhere}
.tick small{font-size:15px;color:var(--muted)}
.clues{display:flex;flex-direction:column;gap:14px}
.clues h2.t{font-size:21px}
.clues .acts{flex-wrap:nowrap}
.clues .acts>.btn{padding-inline:14px}
*+.clues{border-top:1px solid var(--line);padding-top:18px}
.clue{display:flex;gap:12px;padding:16px 0 10px}
.clue+.clue{border-top:1px solid var(--line)}
.replies .clue{padding:6px 0;border:0}
.clue>div{flex:1;min-width:0;display:flex;flex-direction:column;gap:6px}
.face{flex:none;width:34px;height:34px;border-radius:50%;background:var(--sel);color:var(--text);font-weight:700;font-size:15px;display:grid;place-items:center}
.by{display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px}
.by b,.badge{min-width:0;overflow-wrap:anywhere}
.by small{font-size:14px;color:var(--muted)}
.badge{font-size:13px;font-weight:700;color:#171719;background:#d8d8dc;border-radius:6px;padding:0 7px}
.cover{min-height:44px;padding:8px 14px;border-radius:10px;background:var(--card);color:var(--sec);font-weight:600;display:flex;align-items:center;gap:10px;align-self:flex-start;text-align:left}
.cover:hover{background:var(--quiet);color:#fff}
[aria-expanded=true]>.shut,[aria-expanded=false]>.shown{display:none}
.foot{display:flex;flex-wrap:wrap;gap:4px;margin-left:-10px}
.soft{min-height:44px;padding:0 10px;border-radius:10px;background:none;color:var(--muted);font-size:15px;font-weight:600;display:flex;align-items:center;gap:8px}
.soft:hover{background:var(--card);color:#fff}
.soft[aria-pressed=true]{color:var(--pass)}
.replies{display:flex;flex-direction:column;gap:8px}
.replies .i{min-height:46px;width:100%}
.lab-tone{color:var(--lab)}
.talk{color:#f08bb4}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
body.vscode-high-contrast :is(button,.box,.card,.out,.tip,.i){border:1px solid #fff}
body.vscode-high-contrast .tabs [aria-pressed=true]{border-bottom:3px solid #fff}

/* Short windows: less air around things, so the task and the results both stay readable. */
@media(max-height:760px){.head{padding:7px 14px}.head h1{font-size:19px}.tabs button{min-height:44px}.big,.btn.tall,.alldone{min-height:50px}.box{min-height:92px}.scroll{padding:12px 16px}h2.t{font-size:21px}.sash{height:8px}.card{padding:10px 14px 12px;gap:8px}.col:has(>.checks.two){gap:8px}.btn{min-height:44px}}
/* A long name goes on a second line. */
/* One line or two, the title takes the same room: nothing below it moves from lab to lab. */
@media(max-width:519px){.head>div{min-height:69px;display:flex;flex-direction:column;justify-content:center}.head h1{font-size:19px;white-space:normal;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow-wrap:anywhere}}
/* The way back takes the place of the answer's button: below it nothing may move. */
@media(max-width:519px){.swap>.acts{flex-wrap:nowrap}.swap>.acts>.btn{flex:1;padding-inline:8px}}
@media(max-width:460px){.swap{min-height:160px}}
@media(max-width:310px){.swap{min-height:185px}.tabs button{padding-inline:2px}}
/* A narrow panel: one column. */
@media(max-width:419px){.head>div{min-height:64px}.head{gap:8px;padding:10px 8px}.head h1{font-size:17px}.tabs{padding:0 2px;gap:0}.tabs button{padding-inline:5px}#stack{padding:0 6px 6px}.scroll{padding:12px}.checks.two{grid-template-columns:minmax(0,1fr)}.vals>div{grid-template-columns:minmax(0,1fr)}.tall.two{grid-template-columns:minmax(0,1fr);gap:10px}.vals.two>:nth-child(3){grid-column:auto}.run{flex-wrap:wrap}.run>.big,.run>.alldone{flex-basis:100%}.run>.btn{flex:1}.clues .acts>.btn{flex:1;padding-inline:4px;gap:6px;font-size:15px}}
/* Down to 170px, where the editor itself stops the edge: smaller, the name on its own line, tabs two by two. */
@media(max-width:300px){#app{zoom:.88}.head{flex-wrap:wrap;gap:6px 8px}.head>div{order:1;flex-basis:100%}.head nav{margin-left:auto}.tabs{display:grid;grid-template-columns:1fr 1fr;overflow:visible}.tabs button{min-height:40px;padding:3px 4px 0;white-space:normal;line-height:1.2}.big small{display:none}.box{min-height:150px}.scroll{padding:10px}.task p,.task li{font-size:16px;line-height:1.6}.task ul,.task ol{padding-left:18px}.cases,.cases tbody,.cases tr,.cases th,.cases td{display:block;border:0}.cases thead{display:none}.cases tr{padding:8px 0;border-top:1px solid var(--line)}.cases tbody tr>*,.cases th,.cases td{border:0;padding:2px 0;white-space:normal}.chk{gap:8px}.more{padding-left:0}.name{font-size:16px;gap:8px}.card{padding:10px}.ways{grid-template-columns:minmax(0,1fr)}.clues .acts{flex-wrap:wrap}.clues .acts>.btn{flex:1 0 100%}.clue{flex-wrap:wrap}.clue>div{flex-basis:100%}}
/* Room for "Send request" on two lines, also when the lab has "Try it" there. */
@media(max-width:220px){#app{zoom:.8}.tabs button{min-height:44px}.swap>.acts{flex-direction:column}.swap>.acts>.btn{flex:none}}
/* Narrow and short: Run and Hint share one row, so both stay in sight. */
@media(max-width:419px) and (max-height:600px){.run>#run.big{flex-basis:0}.run>#run.big small{display:none}}
`;
