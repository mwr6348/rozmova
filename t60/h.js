// test harness (temporary)
export const H = { log: [] };
const W = window;
export async function setup(model = 'onnx-community/whisper-base'){
  const tf = await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/+esm');
  tf.env.allowLocalModels = false;
  const t0 = performance.now();
  const pipe = await tf.pipeline('automatic-speech-recognition', model, { dtype: 'q8', device: 'wasm' });
  H.load = Math.round(performance.now() - t0);
  const tok = pipe.tokenizer, sp = t => tok.encode(t, { add_special_tokens: false });
  const pre = [...sp('<|startoftranscript|>'), ...sp('<|uk|>'), ...sp('<|transcribe|>'), ...sp('<|notimestamps|>')], eot = sp('<|endoftext|>')[0];
  Object.assign(H, { tf, pipe, tok, sp, pre, eot });
  return H.load;
}
export async function enc(audio){ const f = await H.pipe.processor(audio); return await H.pipe.model._encode_input('model', { input_features: f.input_features }, 'last_hidden_state'); }
async function logits(e, ids){ const dec = new H.tf.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]); return (await H.pipe.model({ encoder_outputs: e, decoder_input_ids: dec })).logits; }
function lsm(d, V, i){ let mx = -1e9; for (let v = 0; v < V; v++) if (d[i*V+v] > mx) mx = d[i*V+v]; let z = 0; for (let v = 0; v < V; v++) z += Math.exp(d[i*V+v] - mx); return mx + Math.log(z); }
export async function score(e, text){
  const ids = [...H.pre, ...H.sp(text), H.eot]; const L = await logits(e, ids), V = L.dims[2], d = L.data; let s = 0;
  for (let i = H.pre.length - 1; i < ids.length - 1; i++) s += d[i*V + ids[i+1]] - lsm(d, V, i);
  return s;
}
export async function greedy(e){
  const ids = [...H.pre]; let s = 0;
  for (let k = 0; k < 12; k++){ const L = await logits(e, ids), V = L.dims[2], d = L.data, i = ids.length - 1;
    let mx = -1e9, arg = -1; for (let v = 0; v <= H.eot; v++) if (d[i*V+v] > mx){ mx = d[i*V+v]; arg = v; }
    s += mx - lsm(d, V, i); if (arg === H.eot) break; ids.push(arg); }
  return { text: H.tok.decode(ids.slice(H.pre.length)), s };
}
const cap = w => w[0].toUpperCase() + w.slice(1);
export async function best(e, w){ let m = -1e9; for (const t of [' ' + cap(w), ' ' + cap(w) + '.', ' ' + cap(w) + '!', ' ' + w]) m = Math.max(m, await score(e, t)); return m; }
export async function words(prefixes){
  const set = {};
  for (const p of prefixes){
    const j = await (await fetch('https://commons.wikimedia.org/w/api.php?action=query&list=categorymembers&cmtitle=Category:Lingua_Libre_pronunciation-ukr&cmlimit=12&cmtype=file&cmprop=title|sortkeyprefix&format=json&origin=*&cmstartsortkeyprefix=' + encodeURIComponent(p))).json();
    for (const m of j.query.categorymembers){ const w = m.sortkeyprefix.toLowerCase(); if (/^[а-яіїєґ']{2,6}$/.test(w) && !set[w]) set[w] = m.title; }
  }
  return set;
}
export async function audio(title){
  const j = await (await fetch('https://commons.wikimedia.org/w/api.php?action=query&prop=imageinfo&iiprop=url&format=json&origin=*&titles=' + encodeURIComponent(title))).json();
  const url = Object.values(j.query.pages)[0].imageinfo[0].url;
  const buf = await (await fetch(url)).arrayBuffer(); const oc = new OfflineAudioContext(1, 16000, 16000);
  return (await oc.decodeAudioData(buf)).getChannelData(0);
}
W.H = H; Object.assign(H, { setup, enc, score, greedy, best, words, audio });
export async function calib(set, n = 40){
  const R = { rows: [], encMs: [] }; H.R = R;
  const ws = Object.keys(set).slice(0, n), A = H.A || (H.A = {});
  for (let i = 0; i < ws.length; i++){
    const w = ws[i];
    try{
      const a = A[w] || (A[w] = await audio(set[w]));
      const t0 = performance.now(); const e = await enc(a); R.encMs.push(Math.round(performance.now() - t0));
      const g = await greedy(e); const T = await best(e, w);
      const others = [ws[(i + 1) % ws.length], ws[(i + ws.length - 1) % ws.length], ws[(i + 17) % ws.length]];
      const W = []; for (const o of others) W.push(+((await best(e, o)) - g.s).toFixed(2));
      R.rows.push({ w, free: g.text.trim(), d: +(T - g.s).toFixed(2), wrong: W, others });
    }catch(err){ R.rows.push({ w, err: String(err).slice(0, 120) }); }
  }
  R.done = true; return R;
}
H.calib = calib;
