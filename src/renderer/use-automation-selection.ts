import type { AutomationEditGate } from './use-automation-gesture';
import { useGraphSelection } from './use-graph-selection';

export function useAutomationSelection(scope: string, selectedIds: string[], onSelect: (ids: string[]) => void, gate: AutomationEditGate) {
  return useGraphSelection(scope, selectedIds, onSelect, { selectionPending: gate.selectionPending, blocked: () => gate.commandPending.current || Boolean(gate.clipboardOwner.current) || Boolean(gate.gestureOwner.current) }, 'data-automation-point-id');
}
