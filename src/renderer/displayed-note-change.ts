import type { HumanVariantMidiNoteGroupPropertyChange } from '../common/human-variants';

export type SettingsText = { property: HumanVariantMidiNoteGroupPropertyChange['property'] | ''; value: string };

// Display velocity is 0–127 and MIDI channels are one-based in the editor.
export function displayedNoteChange(settings: SettingsText): HumanVariantMidiNoteGroupPropertyChange | undefined {
  if (!settings.value.trim()) return undefined;
  const value = Number(settings.value);
  if (!Number.isSafeInteger(value)) return undefined;
  const property = settings.property;
  switch (property) {
    case 'startTick': return value >= 0 ? { property, value } : undefined;
    case 'durationTicks': return value >= 1 ? { property, value } : undefined;
    case 'pitch': return value >= 0 && value <= 127 ? { property, value } : undefined;
    case 'velocity': return value >= 0 && value <= 127 ? { property, value: value / 127 } : undefined;
    case 'channel': return value >= 1 && value <= 16 ? { property, value: value - 1 } : undefined;
    default: return undefined;
  }
}
