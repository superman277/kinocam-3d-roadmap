import {buildBVH} from './bvh.js?v=sim1';
self.onmessage = e => {
  const {id, pos} = e.data, t = performance.now(), {nodes, order} = buildBVH(pos);
  self.postMessage({id, nodes, order, pos, ms: performance.now() - t}, [nodes.buffer, order.buffer, pos.buffer]);
};
