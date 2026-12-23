import {bodyGrid, drawerGrid, showBody, showDrawer} from './heat_grid.js?v=sim1';
self.onmessage = e => {
  const {id, geo, body, drawer, absorbed, most, poor} = e.data;
  try {
    const a = bodyGrid(geo, body, most, poor), b = drawerGrid(geo, drawer, absorbed, most); a.show = showBody(a); b.show = showDrawer(b); a.mat = b.mat = null;
    self.postMessage({id, body: a, drawer: b}, [a, b].flatMap(g => [g.G, g.S, g.Q, g.W, g.show.to, g.show.kind, g.show.share, g.show.fill].map(v => v.buffer)));
  } catch (err) { self.postMessage({id, error: String(err.message || err)}); }
};
