export function kulaiMasks(net) {
  let e = new Uint8Array(net.nNodes);
  let a = new Uint8Array(net.nEdges);
  let regionalEdges = 0;
  for (let i = 0; i < net.nEdges; i++) {
    if (net.eFlags[i] & 64) {
      regionalEdges++;
      continue;
    }
    a[i] = 1;
    e[net.eU[i]] = 1;
    e[net.eV[i]] = 1;
  }
  return {
    nodes: e,
    edges: a,
    regionalEdges,
  };
}
