import { useCallback, useEffect, useState } from 'react';

const compactQuery = '(max-width: 900px)';

/** Compact panels are local views; desktop visibility preferences remain independent. */
export function useResponsivePanels() {
  const [compact, setCompact] = useState(() => window.matchMedia(compactQuery).matches);
  const [leftVisible, setLeftVisible] = useState(true); const [rightVisible, setRightVisible] = useState(true);
  const [compactPanel, setCompactPanel] = useState<'left' | 'right'>();
  useEffect(() => {
    const media = window.matchMedia(compactQuery);
    const change = (event: MediaQueryListEvent) => { setCompact(event.matches); setCompactPanel(undefined); };
    media.addEventListener('change', change); return () => media.removeEventListener('change', change);
  }, []);
  const showLeft = useCallback(() => { if (window.matchMedia(compactQuery).matches) setCompactPanel('left'); else setLeftVisible(true); }, []);
  const showRight = useCallback(() => { if (window.matchMedia(compactQuery).matches) setCompactPanel('right'); else setRightVisible(true); }, []);
  const toggleLeft = useCallback(() => { if (window.matchMedia(compactQuery).matches) setCompactPanel(panel => panel === 'left' ? undefined : 'left'); else setLeftVisible(visible => !visible); }, []);
  const toggleRight = useCallback(() => { if (window.matchMedia(compactQuery).matches) setCompactPanel(panel => panel === 'right' ? undefined : 'right'); else setRightVisible(visible => !visible); }, []);
  return { compact, leftVisible: compact ? compactPanel === 'left' : leftVisible, rightVisible: compact ? compactPanel === 'right' : rightVisible, showLeft, showRight, toggleLeft, toggleRight };
}
