// Shared schemas validate base, Main and variant values the same way. Cover
// a wrong type, a missing required member and bounds without repeating the
// same mismatch for each observation side. The first row also drives the UI.
export const variantComparisonOwnerFaults = [
  { label: '[553 baseline] comparison ID', fault: 'comparison ID' },
  { label: '[553 baseline] capture project', fault: 'capture project' },
  { label: 'capture project revision', fault: 'capture project revision' },
  { label: 'capture variant', fault: 'capture variant' },
  { label: 'capture variant revision', fault: 'capture variant revision' },
  { label: 'comparison and capture ID', fault: 'comparison and capture ID' },
  { label: 'missing comparison ID', fault: 'missing comparison ID' },
  { label: 'overlong comparison ID', fault: 'overlong comparison ID' },
] as const;
export const variantComparisonSummaryFaults = [
  {
    "label": "[554 baseline] root boolean",
    "fault": "root boolean"
  },
  {
    "label": "[554 baseline] entity count",
    "fault": "entity count"
  },
  {
    "label": "missing roots",
    "fault": "missing roots"
  },
  {
    "label": "null roots",
    "fault": "null roots"
  },
  {
    "label": "null root entry",
    "fault": "null root entry"
  },
  {
    "label": "missing root flag",
    "fault": "missing root flag"
  },
  {
    "label": "missing required root",
    "fault": "missing required root"
  },
  {
    "label": "extra root",
    "fault": "extra root"
  },
  {
    "label": "missing changes",
    "fault": "missing changes"
  },
  {
    "label": "null changes",
    "fault": "null changes"
  },
  {
    "label": "array changes",
    "fault": "array changes"
  },
  {
    "label": "null count entry",
    "fault": "null count entry"
  },
  {
    "label": "negative count",
    "fault": "negative count"
  },
  {
    "label": "fractional count",
    "fault": "fractional count"
  },
  {
    "label": "unsafe count",
    "fault": "unsafe count"
  },
  {
    "label": "missing count",
    "fault": "missing count"
  },
  {
    "label": "extra count",
    "fault": "extra count"
  },
  {
    "label": "missing conflicts",
    "fault": "missing conflicts"
  },
  {
    "label": "null conflicts",
    "fault": "null conflicts"
  },
  {
    "label": "object conflict member",
    "fault": "object conflict member"
  }
] as const;
export const variantComparisonTextDetailFaults = [
  {
    "label": "null text container",
    "fault": "null text container"
  },
  {
    "label": "null name entry",
    "fault": "null name entry"
  },
  {
    "label": "missing base side",
    "fault": "missing base side"
  },
  {
    "label": "[556 baseline] name base number",
    "fault": "name base number"
  },
  {
    "label": "extra text side",
    "fault": "extra text side"
  },
  {
    "label": "[556 baseline] lyrics base number",
    "fault": "lyrics base number"
  },
  {
    "label": "lyrics variant null",
    "fault": "lyrics variant null"
  },
  {
    "label": "unknown text field",
    "fault": "unknown text field"
  }
] as const;
export const variantComparisonSettingsDetailFaults = [
  {
    "label": "null settings container",
    "fault": "null settings container"
  },
  {
    "label": "missing base side",
    "fault": "missing base side"
  },
  {
    "label": "null base side",
    "fault": "null base side"
  },
  {
    "label": "extra settings side",
    "fault": "extra settings side"
  },
  {
    "label": "extra nested setting",
    "fault": "extra nested setting"
  },
  {
    "label": "missing metronome setting",
    "fault": "missing metronome setting"
  },
  {
    "label": "[557 baseline] unsupported sample rate",
    "fault": "unsupported sample rate"
  },
  {
    "label": "string sample rate",
    "fault": "string sample rate"
  },
  {
    "label": "unsupported channel layout",
    "fault": "unsupported channel layout"
  },
  {
    "label": "unsupported timing resolution",
    "fault": "unsupported timing resolution"
  },
  {
    "label": "unsupported recording bit depth",
    "fault": "unsupported recording bit depth"
  },
  {
    "label": "negative count-in",
    "fault": "negative count-in"
  },
  {
    "label": "count-in above range",
    "fault": "count-in above range"
  },
  {
    "label": "fractional count-in",
    "fault": "fractional count-in"
  },
  {
    "label": "[557 baseline] string metronome flag",
    "fault": "string metronome flag"
  },
  {
    "label": "negative crossfade",
    "fault": "negative crossfade"
  },
  {
    "label": "fractional crossfade",
    "fault": "fractional crossfade"
  },
  {
    "label": "infinite crossfade",
    "fault": "infinite crossfade"
  },
  {
    "label": "loudness below range",
    "fault": "loudness below range"
  },
  {
    "label": "loudness above range",
    "fault": "loudness above range"
  }
] as const;
export const variantComparisonOrderDetailFaults = [
  {
    "label": "null order container",
    "fault": "null order container"
  },
  {
    "label": "null order entry",
    "fault": "null order entry"
  },
  {
    "label": "missing base side",
    "fault": "missing base side"
  },
  {
    "label": "string base side",
    "fault": "string base side"
  },
  {
    "label": "null row",
    "fault": "null row"
  },
  {
    "label": "missing row ID",
    "fault": "missing row ID"
  },
  {
    "label": "[558 baseline] numeric row ID",
    "fault": "numeric row ID"
  },
  {
    "label": "[558 baseline] numeric row label",
    "fault": "numeric row label"
  },
  {
    "label": "extra row field",
    "fault": "extra row field"
  },
  {
    "label": "extra order side",
    "fault": "extra order side"
  },
  {
    "label": "unknown order field",
    "fault": "unknown order field"
  }
] as const;
export const variantComparisonTrackDetailFaults = [
  {
    "fault": "null track list",
    "label": "null track list"
  },
  {
    "fault": "null track row",
    "label": "null track row"
  },
  {
    "fault": "missing trackId",
    "label": "missing trackId"
  },
  {
    "fault": "missing branchChange",
    "label": "missing branchChange"
  },
  {
    "fault": "missing conflict",
    "label": "missing conflict"
  },
  {
    "fault": "missing names",
    "label": "missing names"
  },
  {
    "fault": "numeric track ID",
    "label": "[559 baseline] numeric track ID"
  },
  {
    "fault": "unknown branch change",
    "label": "unknown branch change"
  },
  {
    "fault": "string track conflict",
    "label": "[559 baseline] string track conflict"
  },
  {
    "fault": "null names",
    "label": "null names"
  },
  {
    "fault": "missing base name",
    "label": "missing base name"
  },
  {
    "fault": "numeric name",
    "label": "numeric name"
  },
  {
    "fault": "extra name side",
    "label": "extra name side"
  },
  {
    "fault": "extra track row field",
    "label": "extra track row field"
  },
  {
    "fault": "null mix frames",
    "label": "null mix frames"
  },
  {
    "fault": "missing mix base",
    "label": "missing mix base"
  },
  {
    "fault": "missing mix gain",
    "label": "missing mix gain"
  },
  {
    "fault": "array mix side",
    "label": "array mix side"
  },
  {
    "fault": "extra mix side",
    "label": "extra mix side"
  },
  {
    "fault": "extra mix field",
    "label": "extra mix field"
  },
  {
    "fault": "gain above persisted range",
    "label": "gain above persisted range"
  },
  {
    "fault": "pan below persisted range",
    "label": "pan below persisted range"
  },
  {
    "fault": "string mix mute",
    "label": "string mix mute"
  },
  {
    "fault": "nonfinite mix gain",
    "label": "nonfinite mix gain"
  },
  {
    "fault": "missing properties main",
    "label": "missing properties main"
  },
  {
    "fault": "unknown track kind",
    "label": "unknown track kind"
  },
  {
    "fault": "overlong track color",
    "label": "overlong track color"
  },
  {
    "fault": "string armed flag",
    "label": "string armed flag"
  },
  {
    "fault": "extra property field",
    "label": "extra property field"
  },
  {
    "fault": "missing routing variant",
    "label": "missing routing variant"
  },
  {
    "fault": "unknown routing monitor",
    "label": "unknown routing monitor"
  },
  {
    "fault": "string input channels",
    "label": "string input channels"
  },
  {
    "fault": "decimal input channel",
    "label": "decimal input channel"
  },
  {
    "fault": "negative input channel",
    "label": "negative input channel"
  },
  {
    "fault": "too many input channels",
    "label": "too many input channels"
  },
  {
    "fault": "empty output track ID",
    "label": "empty output track ID"
  },
  {
    "fault": "overlong input device ID",
    "label": "overlong input device ID"
  },
  {
    "fault": "extra routing field",
    "label": "extra routing field"
  },
  {
    "fault": "missing structure main",
    "label": "missing structure main"
  },
  {
    "fault": "numeric parent ID",
    "label": "numeric parent ID"
  },
  {
    "fault": "empty parent ID",
    "label": "empty parent ID"
  },
  {
    "fault": "string comp playback flag",
    "label": "string comp playback flag"
  },
  {
    "fault": "extra structure field",
    "label": "extra structure field"
  },
  {
    "fault": "null member container",
    "label": "null member container"
  },
  {
    "fault": "unknown member field",
    "label": "unknown member field"
  },
  {
    "fault": "missing member base",
    "label": "missing member base"
  },
  {
    "fault": "string member list",
    "label": "string member list"
  },
  {
    "fault": "numeric member ID",
    "label": "numeric member ID"
  },
  {
    "fault": "extra member side",
    "label": "extra member side"
  }
] as const;
export const variantComparisonClipDetailFaults = [
  {
    "label": "null clip list",
    "fault": "null clip list"
  },
  {
    "label": "null clip row",
    "fault": "null clip row"
  },
  {
    "label": "missing clipId",
    "fault": "missing clipId"
  },
  {
    "label": "missing branchChange",
    "fault": "missing branchChange"
  },
  {
    "label": "missing conflict",
    "fault": "missing conflict"
  },
  {
    "label": "missing values",
    "fault": "missing values"
  },
  {
    "label": "[560 baseline] numeric clip ID",
    "fault": "numeric clip ID"
  },
  {
    "label": "unknown clip branch status",
    "fault": "unknown clip branch status"
  },
  {
    "label": "[560 baseline] string clip conflict",
    "fault": "string clip conflict"
  },
  {
    "label": "null clip values",
    "fault": "null clip values"
  },
  {
    "label": "missing base clip values",
    "fault": "missing base clip values"
  },
  {
    "label": "missing clip name",
    "fault": "missing clip name"
  },
  {
    "label": "object clip name",
    "fault": "object clip name"
  },
  {
    "label": "unknown clip kind",
    "fault": "unknown clip kind"
  },
  {
    "label": "decimal clip start",
    "fault": "decimal clip start"
  },
  {
    "label": "zero clip length",
    "fault": "zero clip length"
  },
  {
    "label": "extra clip value",
    "fault": "extra clip value"
  },
  {
    "label": "extra clip row",
    "fault": "extra clip row"
  },
  {
    "label": "null mix triple",
    "fault": "null mix triple"
  },
  {
    "label": "missing mix variant",
    "fault": "missing mix variant"
  },
  {
    "label": "null shaping triple",
    "fault": "null shaping triple"
  },
  {
    "label": "missing shaping variant",
    "fault": "missing shaping variant"
  },
  {
    "label": "null audio triple",
    "fault": "null audio triple"
  },
  {
    "label": "missing audio variant",
    "fault": "missing audio variant"
  },
  {
    "label": "null midiCounts triple",
    "fault": "null midiCounts triple"
  },
  {
    "label": "missing midiCounts variant",
    "fault": "missing midiCounts variant"
  },
  {
    "label": "null takeLane triple",
    "fault": "null takeLane triple"
  },
  {
    "label": "missing takeLane variant",
    "fault": "missing takeLane variant"
  },
  {
    "label": "null color triple",
    "fault": "null color triple"
  },
  {
    "label": "missing color variant",
    "fault": "missing color variant"
  },
  {
    "label": "null warpMarkers triple",
    "fault": "null warpMarkers triple"
  },
  {
    "label": "missing warpMarkers variant",
    "fault": "missing warpMarkers variant"
  },
  {
    "label": "gain above Core range",
    "fault": "gain above Core range"
  },
  {
    "label": "string muted flag",
    "fault": "string muted flag"
  },
  {
    "label": "nonfinite gain",
    "fault": "nonfinite gain"
  },
  {
    "label": "extra mix value",
    "fault": "extra mix value"
  },
  {
    "label": "missing fade in",
    "fault": "missing fade in"
  },
  {
    "label": "object fade curve",
    "fault": "object fade curve"
  },
  {
    "label": "negative fade duration",
    "fault": "negative fade duration"
  },
  {
    "label": "string loop flag",
    "fault": "string loop flag"
  },
  {
    "label": "zero loop length",
    "fault": "zero loop length"
  },
  {
    "label": "incomplete audio side",
    "fault": "incomplete audio side"
  },
  {
    "label": "bad audio stretch mode",
    "fault": "bad audio stretch mode"
  },
  {
    "label": "string audio reverse",
    "fault": "string audio reverse"
  },
  {
    "label": "zero source length",
    "fault": "zero source length"
  },
  {
    "label": "transpose above range",
    "fault": "transpose above range"
  },
  {
    "label": "extra MIDI audio side",
    "fault": "extra MIDI audio side"
  },
  {
    "label": "string MIDI count",
    "fault": "string MIDI count"
  },
  {
    "label": "negative MIDI count",
    "fault": "negative MIDI count"
  },
  {
    "label": "unsafe MIDI count",
    "fault": "unsafe MIDI count"
  },
  {
    "label": "extra audio count",
    "fault": "extra audio count"
  },
  {
    "label": "numeric take lane",
    "fault": "numeric take lane"
  },
  {
    "label": "empty take lane",
    "fault": "empty take lane"
  },
  {
    "label": "extra take lane field",
    "fault": "extra take lane field"
  },
  {
    "label": "numeric clip color",
    "fault": "numeric clip color"
  },
  {
    "label": "extra color side",
    "fault": "extra color side"
  },
  {
    "label": "null midiNotes container",
    "fault": "null midiNotes container"
  },
  {
    "label": "missing midiNotes kinds",
    "fault": "missing midiNotes kinds"
  },
  {
    "label": "unknown midiNotes kind",
    "fault": "unknown midiNotes kind"
  },
  {
    "label": "extra midiNotes side",
    "fault": "extra midiNotes side"
  },
  {
    "label": "null midiControls container",
    "fault": "null midiControls container"
  },
  {
    "label": "missing midiControls kinds",
    "fault": "missing midiControls kinds"
  },
  {
    "label": "unknown midiControls kind",
    "fault": "unknown midiControls kind"
  },
  {
    "label": "extra midiControls side",
    "fault": "extra midiControls side"
  },
  {
    "label": "null midiPitchBends container",
    "fault": "null midiPitchBends container"
  },
  {
    "label": "missing midiPitchBends kinds",
    "fault": "missing midiPitchBends kinds"
  },
  {
    "label": "unknown midiPitchBends kind",
    "fault": "unknown midiPitchBends kind"
  },
  {
    "label": "extra midiPitchBends side",
    "fault": "extra midiPitchBends side"
  },
  {
    "label": "null midiOrders container",
    "fault": "null midiOrders container"
  },
  {
    "label": "missing midiOrders kinds",
    "fault": "missing midiOrders kinds"
  },
  {
    "label": "unknown midiOrders kind",
    "fault": "unknown midiOrders kind"
  },
  {
    "label": "extra midiOrders side",
    "fault": "extra midiOrders side"
  },
  {
    "label": "missing notes list",
    "fault": "missing notes list"
  },
  {
    "label": "null note row",
    "fault": "null note row"
  },
  {
    "label": "numeric note ID",
    "fault": "numeric note ID"
  },
  {
    "label": "missing note side",
    "fault": "missing note side"
  },
  {
    "label": "pitch above MIDI range",
    "fault": "pitch above MIDI range"
  },
  {
    "label": "probability above range",
    "fault": "probability above range"
  },
  {
    "label": "extra note field",
    "fault": "extra note field"
  },
  {
    "label": "string controller list",
    "fault": "string controller list"
  },
  {
    "label": "numeric controller ID",
    "fault": "numeric controller ID"
  },
  {
    "label": "missing controller side",
    "fault": "missing controller side"
  },
  {
    "label": "controller above MIDI range",
    "fault": "controller above MIDI range"
  },
  {
    "label": "controller channel above range",
    "fault": "controller channel above range"
  },
  {
    "label": "string controller value",
    "fault": "string controller value"
  },
  {
    "label": "null bend row",
    "fault": "null bend row"
  },
  {
    "label": "numeric bend ID",
    "fault": "numeric bend ID"
  },
  {
    "label": "missing bend side",
    "fault": "missing bend side"
  },
  {
    "label": "bend outside range",
    "fault": "bend outside range"
  },
  {
    "label": "decimal bend channel",
    "fault": "decimal bend channel"
  },
  {
    "label": "null MIDI orders",
    "fault": "null MIDI orders"
  },
  {
    "label": "unknown MIDI order field",
    "fault": "unknown MIDI order field"
  },
  {
    "label": "missing MIDI order side",
    "fault": "missing MIDI order side"
  },
  {
    "label": "numeric MIDI order ID",
    "fault": "numeric MIDI order ID"
  },
  {
    "label": "unknown warp kind",
    "fault": "unknown warp kind"
  },
  {
    "label": "missing warp markers",
    "fault": "missing warp markers"
  },
  {
    "label": "null warp row",
    "fault": "null warp row"
  },
  {
    "label": "numeric warp ID",
    "fault": "numeric warp ID"
  },
  {
    "label": "negative warp sample",
    "fault": "negative warp sample"
  },
  {
    "label": "decimal warp tick",
    "fault": "decimal warp tick"
  },
  {
    "label": "extra MIDI warp side",
    "fault": "extra MIDI warp side"
  }
] as const;
export const malformedVariantTakeLaneDetails561 = [
  {
    "fault": "null take lane list",
    "label": "null take lane list"
  },
  {
    "fault": "null take lane row",
    "label": "null take lane row"
  },
  {
    "fault": "missing row laneId",
    "label": "missing row laneId"
  },
  {
    "fault": "missing row branchChange",
    "label": "missing row branchChange"
  },
  {
    "fault": "missing row conflict",
    "label": "missing row conflict"
  },
  {
    "fault": "missing row values",
    "label": "missing row values"
  },
  {
    "fault": "numeric lane ID",
    "label": "[561 baseline] numeric lane ID"
  },
  {
    "fault": "unknown branch change",
    "label": "unknown branch change"
  },
  {
    "fault": "prototype branch change",
    "label": "prototype branch change"
  },
  {
    "fault": "string lane conflict",
    "label": "string lane conflict"
  },
  {
    "fault": "null lane values",
    "label": "null lane values"
  },
  {
    "fault": "missing lane values base",
    "label": "missing lane values base"
  },
  {
    "fault": "extra lane values side",
    "label": "extra lane values side"
  },
  {
    "fault": "array lane value side",
    "label": "array lane value side"
  },
  {
    "fault": "numeric lane name",
    "label": "numeric lane name"
  },
  {
    "fault": "string active state",
    "label": "[561 baseline] string active state"
  },
  {
    "fault": "missing lane value name",
    "label": "missing lane value name"
  },
  {
    "fault": "missing lane value active",
    "label": "missing lane value active"
  },
  {
    "fault": "extra lane value field",
    "label": "extra lane value field"
  },
  {
    "fault": "null clip membership",
    "label": "null clip membership"
  },
  {
    "fault": "missing clip membership base",
    "label": "missing clip membership base"
  },
  {
    "fault": "extra clip membership side",
    "label": "extra clip membership side"
  },
  {
    "fault": "string clip member list",
    "label": "string clip member list"
  },
  {
    "fault": "numeric clip member ID",
    "label": "numeric clip member ID"
  },
  {
    "fault": "extra take lane row field",
    "label": "extra take lane row field"
  }
] as const;
export const malformedVariantCompDetails562 = [
  {
    "fault": "null segment list",
    "label": "null segment list"
  },
  {
    "fault": "null segment row",
    "label": "null segment row"
  },
  {
    "fault": "missing row segmentId",
    "label": "missing row segmentId"
  },
  {
    "fault": "missing row branchChange",
    "label": "missing row branchChange"
  },
  {
    "fault": "missing row conflict",
    "label": "missing row conflict"
  },
  {
    "fault": "missing row values",
    "label": "missing row values"
  },
  {
    "fault": "numeric segment ID",
    "label": "[562 baseline] numeric segment ID"
  },
  {
    "fault": "unknown branch change",
    "label": "unknown branch change"
  },
  {
    "fault": "prototype branch change",
    "label": "prototype branch change"
  },
  {
    "fault": "string segment conflict",
    "label": "string segment conflict"
  },
  {
    "fault": "null segment values",
    "label": "null segment values"
  },
  {
    "fault": "missing segment values base",
    "label": "missing segment values base"
  },
  {
    "fault": "extra segment values side",
    "label": "extra segment values side"
  },
  {
    "fault": "array segment value side",
    "label": "array segment value side"
  },
  {
    "fault": "missing segment value trackId",
    "label": "missing segment value trackId"
  },
  {
    "fault": "missing segment value startTick",
    "label": "missing segment value startTick"
  },
  {
    "fault": "numeric segment track",
    "label": "numeric segment track"
  },
  {
    "fault": "string start tick",
    "label": "string start tick"
  },
  {
    "fault": "negative start tick",
    "label": "negative start tick"
  },
  {
    "fault": "decimal start tick",
    "label": "decimal start tick"
  },
  {
    "fault": "unsafe start tick",
    "label": "unsafe start tick"
  },
  {
    "fault": "NaN start tick",
    "label": "NaN start tick"
  },
  {
    "fault": "string end tick",
    "label": "[562 baseline] string end tick"
  },
  {
    "fault": "negative end tick",
    "label": "negative end tick"
  },
  {
    "fault": "unsafe end tick",
    "label": "unsafe end tick"
  },
  {
    "fault": "extra segment value field",
    "label": "extra segment value field"
  },
  {
    "fault": "extra segment row field",
    "label": "extra segment row field"
  }
] as const;
export const malformedVariantDeviceDetails563 = [
  {
    "fault": "null device list",
    "label": "null device list"
  },
  {
    "fault": "null device row",
    "label": "null device row"
  },
  {
    "fault": "missing device deviceId",
    "label": "missing device deviceId"
  },
  {
    "fault": "missing device branchChange",
    "label": "missing device branchChange"
  },
  {
    "fault": "missing device conflict",
    "label": "missing device conflict"
  },
  {
    "fault": "missing device values",
    "label": "missing device values"
  },
  {
    "fault": "numeric device ID",
    "label": "[563 baseline] numeric device ID"
  },
  {
    "fault": "unknown device branchChange",
    "label": "unknown device branchChange"
  },
  {
    "fault": "prototype device branchChange",
    "label": "prototype device branchChange"
  },
  {
    "fault": "string device conflict",
    "label": "string device conflict"
  },
  {
    "fault": "null device values",
    "label": "null device values"
  },
  {
    "fault": "missing device base side",
    "label": "missing device base side"
  },
  {
    "fault": "extra device value side",
    "label": "extra device value side"
  },
  {
    "fault": "array device value",
    "label": "array device value"
  },
  {
    "fault": "missing device value name",
    "label": "missing device value name"
  },
  {
    "fault": "missing device value format",
    "label": "missing device value format"
  },
  {
    "fault": "numeric device name",
    "label": "numeric device name"
  },
  {
    "fault": "unknown device format",
    "label": "unknown device format"
  },
  {
    "fault": "unknown built-in kind",
    "label": "unknown built-in kind"
  },
  {
    "fault": "extra device value field",
    "label": "extra device value field"
  },
  {
    "fault": "extra device row field",
    "label": "extra device row field"
  },
  {
    "fault": "null device state",
    "label": "null device state"
  },
  {
    "fault": "missing state base side",
    "label": "missing state base side"
  },
  {
    "fault": "extra state side",
    "label": "extra state side"
  },
  {
    "fault": "array state value",
    "label": "array state value"
  },
  {
    "fault": "missing state bypassed",
    "label": "missing state bypassed"
  },
  {
    "fault": "missing state latencySamples",
    "label": "missing state latencySamples"
  },
  {
    "fault": "string bypass flag",
    "label": "string bypass flag"
  },
  {
    "fault": "string latency samples",
    "label": "string latency samples"
  },
  {
    "fault": "negative latency samples",
    "label": "negative latency samples"
  },
  {
    "fault": "decimal latency samples",
    "label": "decimal latency samples"
  },
  {
    "fault": "unsafe latency samples",
    "label": "unsafe latency samples"
  },
  {
    "fault": "NaN latency samples",
    "label": "NaN latency samples"
  },
  {
    "fault": "extra state value field",
    "label": "extra state value field"
  },
  {
    "fault": "null parameter detail",
    "label": "null parameter detail"
  },
  {
    "fault": "missing parameters presence",
    "label": "missing parameters presence"
  },
  {
    "fault": "missing parameters rows",
    "label": "missing parameters rows"
  },
  {
    "fault": "null parameter presence",
    "label": "null parameter presence"
  },
  {
    "fault": "missing parameter presence base",
    "label": "missing parameter presence base"
  },
  {
    "fault": "string parameter presence base",
    "label": "string parameter presence base"
  },
  {
    "fault": "extra parameter presence field",
    "label": "extra parameter presence field"
  },
  {
    "fault": "null parameter rows",
    "label": "null parameter rows"
  },
  {
    "fault": "null parameter row",
    "label": "null parameter row"
  },
  {
    "fault": "missing parameter row parameterId",
    "label": "missing parameter row parameterId"
  },
  {
    "fault": "missing parameter row values",
    "label": "missing parameter row values"
  },
  {
    "fault": "numeric parameter key",
    "label": "numeric parameter key"
  },
  {
    "fault": "null parameter values",
    "label": "null parameter values"
  },
  {
    "fault": "missing parameter base side",
    "label": "missing parameter base side"
  },
  {
    "fault": "extra parameter value side",
    "label": "extra parameter value side"
  },
  {
    "fault": "array parameter value",
    "label": "array parameter value"
  },
  {
    "fault": "missing parameter value id",
    "label": "missing parameter value id"
  },
  {
    "fault": "missing parameter value value",
    "label": "missing parameter value value"
  },
  {
    "fault": "missing parameter value automatable",
    "label": "missing parameter value automatable"
  },
  {
    "fault": "numeric parameter id",
    "label": "numeric parameter id"
  },
  {
    "fault": "string parameter value",
    "label": "[563 baseline] string parameter value"
  },
  {
    "fault": "NaN parameter value",
    "label": "NaN parameter value"
  },
  {
    "fault": "null parameter unit",
    "label": "null parameter unit"
  },
  {
    "fault": "string parameter automatable",
    "label": "string parameter automatable"
  },
  {
    "fault": "extra parameter value field",
    "label": "extra parameter value field"
  },
  {
    "fault": "extra parameter row field",
    "label": "extra parameter row field"
  },
  {
    "fault": "extra parameter detail field",
    "label": "extra parameter detail field"
  }
] as const;
export const malformedVariantRoutingDetails564 = [
  {
    "fault": "null routing list",
    "label": "null routing list"
  },
  {
    "fault": "null routing row",
    "label": "null routing row"
  },
  {
    "fault": "missing routing map",
    "label": "missing routing map"
  },
  {
    "fault": "missing routing routingId",
    "label": "missing routing routingId"
  },
  {
    "fault": "missing routing branchChange",
    "label": "missing routing branchChange"
  },
  {
    "fault": "missing routing conflict",
    "label": "missing routing conflict"
  },
  {
    "fault": "missing routing values",
    "label": "missing routing values"
  },
  {
    "fault": "numeric routing ID",
    "label": "[564 baseline] numeric routing ID"
  },
  {
    "fault": "unknown routing map",
    "label": "unknown routing map"
  },
  {
    "fault": "unknown branch routing change",
    "label": "unknown branch routing change"
  },
  {
    "fault": "prototype branch routing change",
    "label": "prototype branch routing change"
  },
  {
    "fault": "string routing conflict",
    "label": "string routing conflict"
  },
  {
    "fault": "null routing values",
    "label": "null routing values"
  },
  {
    "fault": "missing routing base side",
    "label": "missing routing base side"
  },
  {
    "fault": "extra routing side",
    "label": "extra routing side"
  },
  {
    "fault": "array routing value",
    "label": "array routing value"
  },
  {
    "fault": "missing routing kind",
    "label": "missing routing kind"
  },
  {
    "fault": "unknown routing kind",
    "label": "unknown routing kind"
  },
  {
    "fault": "numeric routing kind",
    "label": "numeric routing kind"
  },
  {
    "fault": "missing routing source",
    "label": "missing routing source"
  },
  {
    "fault": "numeric routing source",
    "label": "numeric routing source"
  },
  {
    "fault": "send missing gainDb",
    "label": "send missing gainDb"
  },
  {
    "fault": "send missing preFader",
    "label": "send missing preFader"
  },
  {
    "fault": "send string gain",
    "label": "send string gain"
  },
  {
    "fault": "send NaN gain",
    "label": "send NaN gain"
  },
  {
    "fault": "send below range gain",
    "label": "send below range gain"
  },
  {
    "fault": "send above range gain",
    "label": "send above range gain"
  },
  {
    "fault": "send string pre-fader",
    "label": "send string pre-fader"
  },
  {
    "fault": "send extra value field",
    "label": "send extra value field"
  },
  {
    "fault": "sidechain negative bus",
    "label": "sidechain negative bus"
  },
  {
    "fault": "sidechain decimal bus",
    "label": "sidechain decimal bus"
  },
  {
    "fault": "sidechain unsafe bus",
    "label": "sidechain unsafe bus"
  },
  {
    "fault": "send map has sidechain base",
    "label": "send map has sidechain base"
  },
  {
    "fault": "sidechain map has send base",
    "label": "sidechain map has send base"
  },
  {
    "fault": "send map has sidechain main",
    "label": "send map has sidechain main"
  },
  {
    "fault": "sidechain map has send main",
    "label": "sidechain map has send main"
  },
  {
    "fault": "send map has sidechain variant",
    "label": "send map has sidechain variant"
  },
  {
    "fault": "sidechain map has send variant",
    "label": "[564 baseline] sidechain map has send variant"
  },
  {
    "fault": "extra routing row field",
    "label": "extra routing row field"
  }
] as const;
export const malformedVariantAutomationDetails565 = [
  {
    "fault": "null automation list",
    "label": "null automation list"
  },
  {
    "fault": "null automation row",
    "label": "null automation row"
  },
  {
    "fault": "missing automation laneId",
    "label": "missing automation laneId"
  },
  {
    "fault": "missing automation branchChange",
    "label": "missing automation branchChange"
  },
  {
    "fault": "missing automation conflict",
    "label": "missing automation conflict"
  },
  {
    "fault": "missing automation values",
    "label": "missing automation values"
  },
  {
    "fault": "numeric automation lane ID",
    "label": "[565 baseline] numeric automation lane ID"
  },
  {
    "fault": "unknown automation branchChange",
    "label": "unknown automation branchChange"
  },
  {
    "fault": "prototype automation branchChange",
    "label": "prototype automation branchChange"
  },
  {
    "fault": "string automation conflict",
    "label": "string automation conflict"
  },
  {
    "fault": "extra automation row field",
    "label": "extra automation row field"
  },
  {
    "fault": "null automation values",
    "label": "null automation values"
  },
  {
    "fault": "missing automation base side",
    "label": "missing automation base side"
  },
  {
    "fault": "numeric automation base side",
    "label": "numeric automation base side"
  },
  {
    "fault": "extra automation side",
    "label": "extra automation side"
  },
  {
    "fault": "missing automation lane trackId",
    "label": "missing automation lane trackId"
  },
  {
    "fault": "missing automation lane target",
    "label": "missing automation lane target"
  },
  {
    "fault": "missing automation lane armed",
    "label": "missing automation lane armed"
  },
  {
    "fault": "numeric automation track ID",
    "label": "numeric automation track ID"
  },
  {
    "fault": "null automation target",
    "label": "null automation target"
  },
  {
    "fault": "missing automation target kind",
    "label": "missing automation target kind"
  },
  {
    "fault": "unknown automation target kind",
    "label": "unknown automation target kind"
  },
  {
    "fault": "numeric automation target kind",
    "label": "numeric automation target kind"
  },
  {
    "fault": "missing automation track parameter",
    "label": "missing automation track parameter"
  },
  {
    "fault": "unknown automation track parameter",
    "label": "unknown automation track parameter"
  },
  {
    "fault": "extra automation track target field",
    "label": "extra automation track target field"
  },
  {
    "fault": "missing automation device deviceId",
    "label": "missing automation device deviceId"
  },
  {
    "fault": "numeric automation device deviceId",
    "label": "numeric automation device deviceId"
  },
  {
    "fault": "string automation lane armed",
    "label": "string automation lane armed"
  },
  {
    "fault": "null automation bypass",
    "label": "null automation bypass"
  },
  {
    "fault": "extra automation lane value field",
    "label": "extra automation lane value field"
  },
  {
    "fault": "null automation points",
    "label": "null automation points"
  },
  {
    "fault": "missing automation points presence",
    "label": "missing automation points presence"
  },
  {
    "fault": "missing automation points order",
    "label": "missing automation points order"
  },
  {
    "fault": "missing automation points rows",
    "label": "missing automation points rows"
  },
  {
    "fault": "extra automation points field",
    "label": "extra automation points field"
  },
  {
    "fault": "null automation points presence",
    "label": "null automation points presence"
  },
  {
    "fault": "missing automation points presence base",
    "label": "missing automation points presence base"
  },
  {
    "fault": "extra automation points presence side",
    "label": "extra automation points presence side"
  },
  {
    "fault": "null automation points order",
    "label": "null automation points order"
  },
  {
    "fault": "missing automation points order base",
    "label": "missing automation points order base"
  },
  {
    "fault": "extra automation points order side",
    "label": "extra automation points order side"
  },
  {
    "fault": "string automation points presence base",
    "label": "string automation points presence base"
  },
  {
    "fault": "string automation points order base",
    "label": "string automation points order base"
  },
  {
    "fault": "numeric automation order entry base",
    "label": "numeric automation order entry base"
  },
  {
    "fault": "null automation order entry",
    "label": "null automation order entry"
  },
  {
    "fault": "null automation point rows",
    "label": "null automation point rows"
  },
  {
    "fault": "null automation point row",
    "label": "null automation point row"
  },
  {
    "fault": "missing automation point row pointId",
    "label": "missing automation point row pointId"
  },
  {
    "fault": "missing automation point row values",
    "label": "missing automation point row values"
  },
  {
    "fault": "numeric automation point key",
    "label": "numeric automation point key"
  },
  {
    "fault": "extra automation point row field",
    "label": "extra automation point row field"
  },
  {
    "fault": "null automation point values",
    "label": "null automation point values"
  },
  {
    "fault": "missing automation point base side",
    "label": "missing automation point base side"
  },
  {
    "fault": "numeric automation point base side",
    "label": "numeric automation point base side"
  },
  {
    "fault": "extra automation point side",
    "label": "extra automation point side"
  },
  {
    "fault": "missing automation point id",
    "label": "missing automation point id"
  },
  {
    "fault": "missing automation point tick",
    "label": "missing automation point tick"
  },
  {
    "fault": "missing automation point curve",
    "label": "missing automation point curve"
  },
  {
    "fault": "numeric automation recorded point ID",
    "label": "numeric automation recorded point ID"
  },
  {
    "fault": "string automation point tick",
    "label": "string automation point tick"
  },
  {
    "fault": "negative automation point tick",
    "label": "negative automation point tick"
  },
  {
    "fault": "fractional automation point tick",
    "label": "fractional automation point tick"
  },
  {
    "fault": "unsafe automation point tick",
    "label": "unsafe automation point tick"
  },
  {
    "fault": "NaN automation point tick",
    "label": "NaN automation point tick"
  },
  {
    "fault": "string automation point value",
    "label": "[565 baseline] string automation point value"
  },
  {
    "fault": "negative infinite automation point value",
    "label": "negative infinite automation point value"
  },
  {
    "fault": "unknown automation point curve",
    "label": "unknown automation point curve"
  },
  {
    "fault": "null automation point tension",
    "label": "null automation point tension"
  },
  {
    "fault": "below minimum automation point tension",
    "label": "below minimum automation point tension"
  },
  {
    "fault": "above maximum automation point tension",
    "label": "above maximum automation point tension"
  },
  {
    "fault": "extra automation point field",
    "label": "extra automation point field"
  }
] as const;
export const malformedVariantMarkerDetails566 = [
  {
    "fault": "null marker list",
    "label": "null marker list"
  },
  {
    "fault": "null marker row",
    "label": "null marker row"
  },
  {
    "fault": "missing marker markerId",
    "label": "missing marker markerId"
  },
  {
    "fault": "missing marker branchChange",
    "label": "missing marker branchChange"
  },
  {
    "fault": "missing marker conflict",
    "label": "missing marker conflict"
  },
  {
    "fault": "missing marker values",
    "label": "missing marker values"
  },
  {
    "fault": "numeric marker ID",
    "label": "[566 baseline] numeric marker ID"
  },
  {
    "fault": "unknown marker branchChange",
    "label": "unknown marker branchChange"
  },
  {
    "fault": "prototype marker branchChange",
    "label": "prototype marker branchChange"
  },
  {
    "fault": "string marker conflict",
    "label": "string marker conflict"
  },
  {
    "fault": "extra marker row field",
    "label": "extra marker row field"
  },
  {
    "fault": "null marker values",
    "label": "null marker values"
  },
  {
    "fault": "missing marker base side",
    "label": "missing marker base side"
  },
  {
    "fault": "numeric marker base side",
    "label": "numeric marker base side"
  },
  {
    "fault": "extra marker side",
    "label": "extra marker side"
  },
  {
    "fault": "missing marker value name",
    "label": "missing marker value name"
  },
  {
    "fault": "missing marker value kind",
    "label": "missing marker value kind"
  },
  {
    "fault": "missing marker value tick",
    "label": "missing marker value tick"
  },
  {
    "fault": "numeric marker name",
    "label": "numeric marker name"
  },
  {
    "fault": "unknown marker kind",
    "label": "unknown marker kind"
  },
  {
    "fault": "string marker start",
    "label": "[566 baseline] string marker start"
  },
  {
    "fault": "negative marker start",
    "label": "negative marker start"
  },
  {
    "fault": "fractional marker start",
    "label": "fractional marker start"
  },
  {
    "fault": "unsafe marker start",
    "label": "unsafe marker start"
  },
  {
    "fault": "NaN marker start",
    "label": "NaN marker start"
  },
  {
    "fault": "null marker end",
    "label": "null marker end"
  },
  {
    "fault": "negative marker end",
    "label": "negative marker end"
  },
  {
    "fault": "fractional marker end",
    "label": "fractional marker end"
  },
  {
    "fault": "unsafe marker end",
    "label": "unsafe marker end"
  },
  {
    "fault": "extra marker value field",
    "label": "extra marker value field"
  }
] as const;
export const malformedVariantSectionDetails567 = [
  {
    "fault": "null section list",
    "label": "null section list"
  },
  {
    "fault": "null section row",
    "label": "null section row"
  },
  {
    "fault": "missing section sectionId",
    "label": "missing section sectionId"
  },
  {
    "fault": "missing section branchChange",
    "label": "missing section branchChange"
  },
  {
    "fault": "missing section conflict",
    "label": "missing section conflict"
  },
  {
    "fault": "missing section values",
    "label": "missing section values"
  },
  {
    "fault": "numeric section ID",
    "label": "[567 baseline] numeric section ID"
  },
  {
    "fault": "unknown section branchChange",
    "label": "unknown section branchChange"
  },
  {
    "fault": "prototype section branchChange",
    "label": "prototype section branchChange"
  },
  {
    "fault": "string section conflict",
    "label": "string section conflict"
  },
  {
    "fault": "extra section row field",
    "label": "extra section row field"
  },
  {
    "fault": "null section values",
    "label": "null section values"
  },
  {
    "fault": "missing section base side",
    "label": "missing section base side"
  },
  {
    "fault": "numeric section base side",
    "label": "numeric section base side"
  },
  {
    "fault": "extra section values side",
    "label": "extra section values side"
  },
  {
    "fault": "missing section value name",
    "label": "missing section value name"
  },
  {
    "fault": "missing section value startTick",
    "label": "missing section value startTick"
  },
  {
    "fault": "numeric section name",
    "label": "numeric section name"
  },
  {
    "fault": "string section start",
    "label": "string section start"
  },
  {
    "fault": "null section start",
    "label": "null section start"
  },
  {
    "fault": "negative section start",
    "label": "negative section start"
  },
  {
    "fault": "fractional section start",
    "label": "fractional section start"
  },
  {
    "fault": "unsafe section start",
    "label": "unsafe section start"
  },
  {
    "fault": "NaN section start",
    "label": "NaN section start"
  },
  {
    "fault": "negative section end",
    "label": "negative section end"
  },
  {
    "fault": "fractional section end",
    "label": "fractional section end"
  },
  {
    "fault": "unsafe section end",
    "label": "unsafe section end"
  },
  {
    "fault": "string section energy",
    "label": "[567 baseline] string section energy"
  },
  {
    "fault": "negative section energy",
    "label": "negative section energy"
  },
  {
    "fault": "above one section energy",
    "label": "above one section energy"
  },
  {
    "fault": "null section prompt",
    "label": "null section prompt"
  },
  {
    "fault": "extra section value field",
    "label": "extra section value field"
  }
] as const;
export const malformedVariantTimingDetails568 = [
  {
    "fault": "null timing list",
    "label": "null timing list"
  },
  {
    "fault": "null timing row",
    "label": "null timing row"
  },
  {
    "fault": "missing timing map",
    "label": "missing timing map"
  },
  {
    "fault": "missing timing eventId",
    "label": "missing timing eventId"
  },
  {
    "fault": "missing timing branchChange",
    "label": "missing timing branchChange"
  },
  {
    "fault": "missing timing conflict",
    "label": "missing timing conflict"
  },
  {
    "fault": "missing timing values",
    "label": "missing timing values"
  },
  {
    "fault": "unknown timing map",
    "label": "unknown timing map"
  },
  {
    "fault": "numeric timing ID",
    "label": "[568 baseline] numeric timing ID"
  },
  {
    "fault": "unknown timing branchChange",
    "label": "unknown timing branchChange"
  },
  {
    "fault": "prototype timing branchChange",
    "label": "prototype timing branchChange"
  },
  {
    "fault": "string timing conflict",
    "label": "string timing conflict"
  },
  {
    "fault": "extra timing row field",
    "label": "extra timing row field"
  },
  {
    "fault": "null timing values",
    "label": "null timing values"
  },
  {
    "fault": "missing timing base side",
    "label": "missing timing base side"
  },
  {
    "fault": "numeric timing base side",
    "label": "numeric timing base side"
  },
  {
    "fault": "extra timing values side",
    "label": "extra timing values side"
  },
  {
    "fault": "missing tempo value kind",
    "label": "missing tempo value kind"
  },
  {
    "fault": "missing tempo value tick",
    "label": "missing tempo value tick"
  },
  {
    "fault": "missing tempo value curve",
    "label": "missing tempo value curve"
  },
  {
    "fault": "string tempo tick",
    "label": "string tempo tick"
  },
  {
    "fault": "null tempo tick",
    "label": "null tempo tick"
  },
  {
    "fault": "negative tempo tick",
    "label": "negative tempo tick"
  },
  {
    "fault": "fractional tempo tick",
    "label": "fractional tempo tick"
  },
  {
    "fault": "unsafe tempo tick",
    "label": "unsafe tempo tick"
  },
  {
    "fault": "NaN tempo tick",
    "label": "NaN tempo tick"
  },
  {
    "fault": "extra tempo value field",
    "label": "extra tempo value field"
  },
  {
    "fault": "missing meter value kind",
    "label": "missing meter value kind"
  },
  {
    "fault": "missing meter value denominator",
    "label": "missing meter value denominator"
  },
  {
    "fault": "negative meter tick",
    "label": "negative meter tick"
  },
  {
    "fault": "fractional meter tick",
    "label": "fractional meter tick"
  },
  {
    "fault": "unsafe meter tick",
    "label": "unsafe meter tick"
  },
  {
    "fault": "unknown timing kind",
    "label": "unknown timing kind"
  },
  {
    "fault": "numeric timing kind",
    "label": "numeric timing kind"
  },
  {
    "fault": "below twenty tempo BPM",
    "label": "below twenty tempo BPM"
  },
  {
    "fault": "above four hundred tempo BPM",
    "label": "above four hundred tempo BPM"
  },
  {
    "fault": "unknown tempo curve",
    "label": "unknown tempo curve"
  },
  {
    "fault": "zero meter numerator",
    "label": "zero meter numerator"
  },
  {
    "fault": "above thirty two meter numerator",
    "label": "above thirty two meter numerator"
  },
  {
    "fault": "fractional meter numerator",
    "label": "fractional meter numerator"
  },
  {
    "fault": "string meter denominator",
    "label": "string meter denominator"
  },
  {
    "fault": "null meter denominator",
    "label": "null meter denominator"
  },
  {
    "fault": "zero meter denominator",
    "label": "zero meter denominator"
  },
  {
    "fault": "unsupported three meter denominator",
    "label": "unsupported three meter denominator"
  },
  {
    "fault": "unsupported sixty four meter denominator",
    "label": "unsupported sixty four meter denominator"
  },
  {
    "fault": "NaN meter denominator",
    "label": "NaN meter denominator"
  },
  {
    "fault": "infinite meter denominator",
    "label": "infinite meter denominator"
  },
  {
    "fault": "tempo row with meter value",
    "label": "[568 baseline] tempo row with meter value"
  },
  {
    "fault": "meter row with tempo value",
    "label": "meter row with tempo value"
  }
] as const;
export const malformedVariantSfxDetails569 = [
  {
    "fault": "null SFX list",
    "label": "null SFX list"
  },
  {
    "fault": "null SFX row",
    "label": "null SFX row"
  },
  {
    "fault": "missing SFX deliverableId",
    "label": "missing SFX deliverableId"
  },
  {
    "fault": "missing SFX branchChange",
    "label": "missing SFX branchChange"
  },
  {
    "fault": "missing SFX conflict",
    "label": "missing SFX conflict"
  },
  {
    "fault": "missing SFX values",
    "label": "missing SFX values"
  },
  {
    "fault": "numeric deliverable ID",
    "label": "[569 baseline] numeric deliverable ID"
  },
  {
    "fault": "outside SFX branchChange",
    "label": "outside SFX branchChange"
  },
  {
    "fault": "constructor SFX branchChange",
    "label": "constructor SFX branchChange"
  },
  {
    "fault": "string SFX conflict",
    "label": "string SFX conflict"
  },
  {
    "fault": "extra SFX row field",
    "label": "extra SFX row field"
  },
  {
    "fault": "null SFX values",
    "label": "null SFX values"
  },
  {
    "fault": "missing SFX base values",
    "label": "missing SFX base values"
  },
  {
    "fault": "numeric SFX base values",
    "label": "numeric SFX base values"
  },
  {
    "fault": "extra SFX values side",
    "label": "extra SFX values side"
  },
  {
    "fault": "missing deliverable value name",
    "label": "missing deliverable value name"
  },
  {
    "fault": "missing deliverable value startTick",
    "label": "missing deliverable value startTick"
  },
  {
    "fault": "missing deliverable value exportFormat",
    "label": "missing deliverable value exportFormat"
  },
  {
    "fault": "numeric deliverable name",
    "label": "numeric deliverable name"
  },
  {
    "fault": "null deliverable name",
    "label": "null deliverable name"
  },
  {
    "fault": "string deliverable startTick",
    "label": "string deliverable startTick"
  },
  {
    "fault": "null deliverable startTick",
    "label": "null deliverable startTick"
  },
  {
    "fault": "negative deliverable startTick",
    "label": "negative deliverable startTick"
  },
  {
    "fault": "fractional deliverable startTick",
    "label": "fractional deliverable startTick"
  },
  {
    "fault": "unsafe deliverable startTick",
    "label": "unsafe deliverable startTick"
  },
  {
    "fault": "NaN deliverable startTick",
    "label": "NaN deliverable startTick"
  },
  {
    "fault": "negative deliverable endTick",
    "label": "negative deliverable endTick"
  },
  {
    "fault": "fractional deliverable endTick",
    "label": "fractional deliverable endTick"
  },
  {
    "fault": "unsafe deliverable endTick",
    "label": "unsafe deliverable endTick"
  },
  {
    "fault": "zero deliverable variant count",
    "label": "zero deliverable variant count"
  },
  {
    "fault": "above thousand deliverable variant count",
    "label": "above thousand deliverable variant count"
  },
  {
    "fault": "fractional deliverable variant count",
    "label": "fractional deliverable variant count"
  },
  {
    "fault": "unknown deliverable export format",
    "label": "unknown deliverable export format"
  },
  {
    "fault": "extra deliverable value field",
    "label": "extra deliverable value field"
  },
  {
    "fault": "null SFX state frames",
    "label": "null SFX state frames"
  },
  {
    "fault": "missing SFX state base side",
    "label": "missing SFX state base side"
  },
  {
    "fault": "numeric SFX state base side",
    "label": "numeric SFX state base side"
  },
  {
    "fault": "extra SFX state side",
    "label": "extra SFX state side"
  },
  {
    "fault": "null SFX variation frames",
    "label": "null SFX variation frames"
  },
  {
    "fault": "missing SFX variation base side",
    "label": "missing SFX variation base side"
  },
  {
    "fault": "numeric SFX variation base side",
    "label": "numeric SFX variation base side"
  },
  {
    "fault": "extra SFX variation side",
    "label": "extra SFX variation side"
  },
  {
    "fault": "null SFX tags frames",
    "label": "null SFX tags frames"
  },
  {
    "fault": "missing SFX tags base side",
    "label": "missing SFX tags base side"
  },
  {
    "fault": "numeric SFX tags base side",
    "label": "numeric SFX tags base side"
  },
  {
    "fault": "extra SFX tags side",
    "label": "extra SFX tags side"
  },
  {
    "fault": "missing SFX state seamlessLoop",
    "label": "missing SFX state seamlessLoop"
  },
  {
    "fault": "missing SFX state tailMilliseconds",
    "label": "missing SFX state tailMilliseconds"
  },
  {
    "fault": "string seamless loop",
    "label": "[569 baseline] string seamless loop"
  },
  {
    "fault": "null seamless loop",
    "label": "null seamless loop"
  },
  {
    "fault": "string SFX loopStartSample",
    "label": "string SFX loopStartSample"
  },
  {
    "fault": "null SFX loopStartSample",
    "label": "null SFX loopStartSample"
  },
  {
    "fault": "negative SFX loopStartSample",
    "label": "negative SFX loopStartSample"
  },
  {
    "fault": "fractional SFX loopStartSample",
    "label": "fractional SFX loopStartSample"
  },
  {
    "fault": "unsafe SFX loopStartSample",
    "label": "unsafe SFX loopStartSample"
  },
  {
    "fault": "NaN SFX loopStartSample",
    "label": "NaN SFX loopStartSample"
  },
  {
    "fault": "negative SFX loopEndSample",
    "label": "negative SFX loopEndSample"
  },
  {
    "fault": "fractional SFX loopEndSample",
    "label": "fractional SFX loopEndSample"
  },
  {
    "fault": "unsafe SFX loopEndSample",
    "label": "unsafe SFX loopEndSample"
  },
  {
    "fault": "negative SFX tail",
    "label": "negative SFX tail"
  },
  {
    "fault": "above minute SFX tail",
    "label": "above minute SFX tail"
  },
  {
    "fault": "fractional SFX tail",
    "label": "fractional SFX tail"
  },
  {
    "fault": "below minus36 SFX loudness",
    "label": "below minus36 SFX loudness"
  },
  {
    "fault": "above minus5 SFX loudness",
    "label": "above minus5 SFX loudness"
  },
  {
    "fault": "extra SFX state value field",
    "label": "extra SFX state value field"
  },
  {
    "fault": "missing SFX variation seed",
    "label": "missing SFX variation seed"
  },
  {
    "fault": "string SFX seed",
    "label": "string SFX seed"
  },
  {
    "fault": "null SFX seed",
    "label": "null SFX seed"
  },
  {
    "fault": "fractional SFX seed",
    "label": "[569 baseline] fractional SFX seed"
  },
  {
    "fault": "positive unsafe SFX seed",
    "label": "positive unsafe SFX seed"
  },
  {
    "fault": "negative unsafe SFX seed",
    "label": "negative unsafe SFX seed"
  },
  {
    "fault": "NaN SFX seed",
    "label": "NaN SFX seed"
  },
  {
    "fault": "negative SFX pitchRangeSemitones",
    "label": "negative SFX pitchRangeSemitones"
  },
  {
    "fault": "above limit SFX pitchRangeSemitones",
    "label": "above limit SFX pitchRangeSemitones"
  },
  {
    "fault": "negative SFX gainRangeDb",
    "label": "negative SFX gainRangeDb"
  },
  {
    "fault": "above limit SFX gainRangeDb",
    "label": "above limit SFX gainRangeDb"
  },
  {
    "fault": "negative SFX timingRangeMilliseconds",
    "label": "negative SFX timingRangeMilliseconds"
  },
  {
    "fault": "above limit SFX timingRangeMilliseconds",
    "label": "above limit SFX timingRangeMilliseconds"
  },
  {
    "fault": "extra SFX variation value field",
    "label": "extra SFX variation value field"
  },
  {
    "fault": "numeric SFX tag entry",
    "label": "[569 baseline] numeric SFX tag entry"
  },
  {
    "fault": "null SFX tag entry",
    "label": "null SFX tag entry"
  },
  {
    "fault": "undefined SFX tag entry",
    "label": "undefined SFX tag entry"
  },
  {
    "fault": "sparse SFX tag list",
    "label": "sparse SFX tag list"
  }
] as const;

export const comparisonCases = {
  __variantComparisonFault: variantComparisonOwnerFaults,
  __variantComparisonSummaryFault: variantComparisonSummaryFaults,
  __variantComparisonTextFault: variantComparisonTextDetailFaults,
  __variantComparisonSettingsFault: variantComparisonSettingsDetailFaults,
  __variantComparisonOrderFault: variantComparisonOrderDetailFaults,
  __variantComparisonTrackFault: variantComparisonTrackDetailFaults,
  __variantComparisonClipFault: variantComparisonClipDetailFaults,
  __variantComparisonTakeLaneFault: malformedVariantTakeLaneDetails561,
  __variantComparisonCompSegmentFault: malformedVariantCompDetails562,
  __variantComparisonDeviceFault: malformedVariantDeviceDetails563,
  __variantComparisonRoutingFault: malformedVariantRoutingDetails564,
  __variantComparisonAutomationFault: malformedVariantAutomationDetails565,
  __variantComparisonMarkerFault: malformedVariantMarkerDetails566,
  __variantComparisonSectionFault: malformedVariantSectionDetails567,
  __variantComparisonTimingFault: malformedVariantTimingDetails568,
  __variantComparisonSfxFault: malformedVariantSfxDetails569,
} as const;
