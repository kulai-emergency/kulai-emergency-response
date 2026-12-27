export class MinHeap {
  keys;
  vals;
  size = 0;
  lastKey = 0;
  constructor(e = 1024) {
    this.keys = new Float64Array(e);
    this.vals = new Int32Array(e);
  }
  push(e, a) {
    if (this.size === this.keys.length) {
      let o = new Float64Array(this.size * 2);
      o.set(this.keys);
      let l = new Int32Array(this.size * 2);
      l.set(this.vals);
      this.keys = o;
      this.vals = l;
    }
    let r = this.size++;
    let keys = this.keys;
    let vals = this.vals;
    while (r > 0) {
      let o = (r - 1) >> 1;
      if (keys[o] <= e) {
        break;
      }
      keys[r] = keys[o];
      vals[r] = vals[o];
      r = o;
    }
    keys[r] = e;
    vals[r] = a;
  }
  pop() {
    let keys = this.keys;
    let vals = this.vals;
    let r = vals[0];
    this.lastKey = keys[0];
    let i = --this.size;
    if (i > 0) {
      let n = keys[i];
      let o = vals[i];
      let l = 0;
      while (true) {
        let c = 2 * l + 1;
        if (c >= i || (c + 1 < i && keys[c + 1] < keys[c] && c++, keys[c] >= n)) {
          break;
        }
        keys[l] = keys[c];
        vals[l] = vals[c];
        l = c;
      }
      keys[l] = n;
      vals[l] = o;
    }
    return r;
  }
}
