"""Packs an STL into the compact format read by src/samples/index.ts (see unpack())."""
import base64, struct, sys, zlib
import numpy as np
src, dst = sys.argv[1], sys.argv[2]; step = 0.001
b = open(src, 'rb').read(); n = int.from_bytes(b[80:84], 'little')
v = np.frombuffer(b[84:], dtype=np.dtype([('n', '<3f4'), ('v', '<9f4'), ('a', '<u2')]), count=n)['v'].reshape(-1, 3).astype(np.float64)
lo = v.min(0); q = np.round((v - lo) / step).astype(np.int64)
u, inv = np.unique(q, axis=0, return_inverse=True); tri = inv.reshape(-1, 3)
tri = tri[(tri[:, 0] != tri[:, 1]) & (tri[:, 1] != tri[:, 2]) & (tri[:, 0] != tri[:, 2])]
c = u[tri].mean(1); tri = tri[np.lexsort((c[:, 0], c[:, 1], c[:, 2]))]
flat = tri.reshape(-1); uniq, idx = np.unique(flat, return_index=True); rank = np.argsort(idx)
new = np.empty(len(u), int); new[uniq[rank]] = np.arange(len(uniq)); u = u[uniq[rank]]; t = new[flat]
zz = lambda x: np.where(x >= 0, 2 * x, -2 * x - 1)
planes = lambda x: b''.join(((x.astype(np.uint32) >> (8 * i)) & 255).astype(np.uint8).tobytes() for i in range(3))
top = np.concatenate([[0], np.maximum.accumulate(t)[:-1] + 1])
raw = struct.pack('<IIffff', len(u), len(t) // 3, step, *lo) + planes(zz(np.diff(u, axis=0, prepend=0)).T.reshape(-1)) + planes(top - t)
z = zlib.compress(raw, 9); open(dst, 'w').write(base64.b64encode(z).decode()); print(len(u), len(t) // 3, len(z) // 1024, 'KB')
