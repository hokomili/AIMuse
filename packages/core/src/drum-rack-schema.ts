import { z } from 'zod';
import { MAX_DRUM_VELOCITY_LAYERS } from './drum-rack-layers';

export const DrumRackVelocityLayerSchema = z.object({
  assetId: z.string().min(1).max(240),
  name: z.string().min(1).max(80).refine(value => value.length <= 80, 'Name exceeds 80 UTF-16 code units.').refine(name => name.trim().length > 0, 'Drum Rack layer names must include a non-whitespace character.').optional(),
  lower: z.number().min(0).max(1), upper: z.number().min(0).max(1),
  gainDb: z.number().finite().min(-48).max(12).optional(),
  tuneSemitones: z.number().finite().min(-48).max(48).optional().describe('Static fractional rate tuning added to pad tuning; changes pitch and source EOF together.'),
}).strict().refine(layer => layer.lower < layer.upper, 'Velocity bands must be nonempty (lower < upper).');

export const DrumRackPadSchema = z.object({
  note: z.number().int().min(0).max(127),
  assetId: z.string().min(1).max(240),
  gainDb: z.number().min(-48).max(12).optional(),
  tuneSemitones: z.number().min(-48).max(48).optional().describe('Per-pad playback-rate tuning in semitones, including fractional values; zero/omitted keeps original pitch. Pitch and duration change together.'),
  chokeGroup: z.number().int().min(0).max(16).optional().describe('Track-local choke group 1..16; zero/omitted is off. Later eligible hits cut earlier voices in this group across clips/channels; hard cuts may click.'),
  velocityLayers: z.array(DrumRackVelocityLayerSchema).max(MAX_DRUM_VELOCITY_LAYERS).refine(layers => {
    const ordered = [...layers].sort((a, b) => a.lower - b.lower);
    return ordered.every((layer, index) => index === 0 || layer.lower >= ordered[index - 1].upper);
  }, 'Velocity bands must be disjoint.').optional().describe('Select one WAV from authored note velocity before gain/controllers. Lower inclusive, upper exclusive except 1; gaps use the required base. No stacking or automatic normalization.'),
}).strict().refine(pad => (pad.velocityLayers ?? []).every(layer => Math.abs((pad.tuneSemitones ?? 0) + (layer.tuneSemitones ?? 0)) <= 48), 'Pad + layer Tune must stay within ±48 semitones; change one explicitly rather than clamping or retuning the other.');

export const DrumRackInstrumentSchema = z.object({
  pads: z.array(DrumRackPadSchema).max(128).refine(pads => new Set(pads.map(pad => pad.note)).size === pads.length, 'Drum Rack notes must be unique.'),
}).strict();
