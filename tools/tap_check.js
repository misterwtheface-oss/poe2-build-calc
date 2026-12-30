// Phone tap regression (2026-12-30: body[data-tree] caught every click and refit the tree). Run from the workspace:
// python tools/app/flow.py poe2-build-calc --clear-storage --step wait:2500 --step "js:$(grep -v '^//' poe2-build-calc/tools/tap_check.js | tr '\n' ' ')" --step wait:300 --step "#card .go" --probe "JSON.stringify(w.__r)"
// pass = zAfterTap equals z0, cardOpen true; after the #card .go step the allocation grows by one.
const st=w.poe2, v=st.view, m=v.m, root=m.nodes.get([...m.alloc.keys()][0]);
const n=m.nodes.get(root.adj.find(id=>{const x=m.nodes.get(id);return !x.a&&x.k!=='root'&&x.k!=='ascStart'}));
v.centerOn(n,0.4); const z0=v.z; const [sx,sy]=v.toScreen(...v.pos(n));
v.hooks.tap(n,'touch',sx,sy); v.cv.dispatchEvent(new MouseEvent('click',{bubbles:true}));
w.__r={z0, zAfterTap:v.z, cardOpen:!d.querySelector("#card").hidden, before:m.alloc.size, get after(){return m.alloc.size}};
