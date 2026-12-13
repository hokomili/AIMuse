# Reproducible PCM source references

The October 26 RC2 repair decision replaces the default source suite's external historical-parent dependencies with fresh deterministic fixtures and independent reference equations. `tests/main/render-pcm-reference.test.ts` replaces `render-pcm-equivalence.test.ts`; `sample-bank-pcm-reference.test.ts` replaces `sample-bank-pcm-equivalence.test.ts`. The originals remain in Git history. Historical reports and exact-parent byte comparisons remain evidence for their original subjects. These new tests make no new claim of byte equivalence to those inaccessible historical subjects.

## Inputs and output oracle

`tests/fixtures/pcm-reference-inputs.ts` specifies fixed entity identities, timestamps, 120 BPM, 960 PPQ and 48 kHz. One tick is exactly 25 frames. Only the fresh run-owned absolute source paths vary. Source PCM uses explicitly written integer PCM16 RIFF, with samples that are exact multiples of 1/8. No historical file, parent program, current renderer output or snapshot generator supplies an expected value.

`pcm-reference-oracle.ts` imports no product rendering, DSP, WAV or analysis helper. It independently writes the expected IEEE-float RIFF layout: 18-byte WAVEFORMATEX (`format=3`, 32 bits, `cbSize=0`), a `fact` frame count, and every interleaved Float32 sample. The tests require exact whole-file bytes, channel count, sample rate, frame count and PCM byte length. The pre-fader case exceeds full scale and therefore also rejects accidental output clamping.

Both suites check the complete result/warning structure, serialized project immutability and unchanged bytes of every input WAV. Analysis checks the complete record, all track peak/RMS values, waveform bins, sample/true peaks and method metadata, and requires the output file to remain absent. Fresh observations are written only after successful assertions to the owned test fixture root.

## Coverage mapping

| Previous scenario | Committed source/reference coverage |
| --- | --- |
| Renderer `stereo` | 100 distinct left/right frames, unity source and master routing; every sample and complete WAV bytes exact. |
| Renderer `range-delay` | Two signed stereo impulses, integer 48-frame delay, feedback 0.5 and wet 0.5; render origin preroll then crop at frame 25 through frame 200. Expected output is the closed-form impulse-response sum, including multiple repeats. |
| Renderer `mono-range` | The distinct stereo sequence cropped at frame 25, then exact `(L+R)/2` fold-down to one channel. |
| Renderer `metronome` | 25,000 frames containing the downbeat and second beat at frames 0/24,000. Independent 960-frame sin-squared clicks use 1320/880 Hz and levels 0.08/0.05. All intervening silence is also compared exactly. |
| Renderer `prefader-send` | Source fader 0.5 plus a unity pre-fader send through an aux. Master output is exactly `1.5*x`, including values above 1. Both routing consumers share the source until its last use. |
| Renderer `isolated-detector` | Selected program track is constant 0.125; excluded detector track contains one 0.5 pulse at final frame 99. The detector is inaudible but controls a -60 dB, ratio-4, 1 ms attack compressor. Its sole nonzero envelope update is `(1-exp(-1/48))*0.5`; the final program sample follows the hard-knee gain equation. All preceding samples remain exactly 0.125. |
| Renderer `analysis` | Distinct sparse stereo impulses, complete analysis and no file. Independent channel power also prevents cancellation/folding from passing. |
| Bank `sampler-root` | Stereo 80-frame source at root key/rate; one-frame onset zero, then exact source samples and source-EOF silence through frame 200. |
| Bank `sampler-zones` | Two disjoint key zones with different mono/stereo source lengths, roots 60/72, velocities 0.5/0.75 and starts at frames 0/75. An intentionally different base source detects accidental root fallback. |
| Bank `sampler-loop-range` | Eight-frame source selects frames 2–5, plays them in reverse and loops the explicit four-frame sequence `[0.5,-0.5,0.25,0.125]` for 200 frames after its onset zero. Prefix/suffix samples must never leak. |
| Bank `drum-layers` | Velocity 0.25/0.75 selects distinct 64/48-frame sources from two disjoint bands, with an intentionally different base. One-shot playback outlasts the one-tick notes. An unmapped note requires the exact complete silent-note warning. |
| Bank `drum-shared` | Two pads share one 64-frame source; hits at frames 0/25 with velocities 0.5/0.75 overlap and sum. One-shot onset and source end remain explicit. Separate bank-capacity tests retain shared-source decoded-budget coverage. |
| Bank `analysis` | Sparse mono Sampler impulses duplicated to stereo, complete analysis and no file; onset, bank loading and routing are included. |

These fresh choices cover each named scenario's contract; they do not reconstruct every unknown historical fixture detail or establish historical sound identity. Existing broader delay, compressor, sampler, drum, loudness and true-peak tests remain necessary. The frozen RC scope requires source verification and supported behavior; it does not independently mandate rereading these exact closed-parent inputs. Any future explicit historical-subject compatibility requirement needs its own permitted evidence route.

## Analysis derivation and numerical bound

The analysis fixtures have 100 frames, so each has one zero-padded 19,200-frame (400 ms) loudness block. The oracle uses the published 48 kHz K-weighting coefficient tables with direct-form-I sample histories, independently of production's parameter-derived coefficients and direct-form-II state. Each block exceeds the -70 LUFS absolute gate; a single positive admitted block necessarily passes its own -10 LU relative gate. Channel powers are summed and the result is `-0.691 + 10*log10(power)`. The sole tolerance is 5e-9 LU, allowing the tabulated coefficient precision and arithmetic ordering. All other analysis fields are exact.

Nonzero impulses in each channel are separated by at least 12 frames. No two impulses can overlap in a 12-tap Annex-2 FIR phase, whose coefficients all have magnitude below 1; the method's retained original sample peak therefore determines the expected estimated true peak. The test checks the complete estimate including rate, oversampling, method, amplitude and dBTP. This restricted analytic case does not claim general intersample-peak conformance.

## Capacity and wrong-result checks

The renderer capacity suite now creates the same fresh pre-fader and isolated-detector graphs. For `B = originFrames * 2 channels * 4 bytes`, the pre-fader peak is exactly `4B`: master, source, retained pre-fader copy and aux coexist before the second consumer retires the source. `4B` is admitted inclusively; `3B` refuses while preserving the prior destination and project. The detector graph peaks at `3B`: master, program and full detector source. Its later excluded audible node is separate and cannot reuse the detector cache as audible content. Existing default-limit, preallocation-refusal, node-retirement, copy/mono and bank-lifetime checks remain.

The renderer reference suite also feeds the same exact-WAV oracle four representative wrong outputs: one changed sample, a one-frame circular timing shift, a post-fader send result (`1*x` instead of `1.5*x`), and an incorrect sample rate. Each must be rejected. Expected data never comes from a renderer call, including these negative cases.
