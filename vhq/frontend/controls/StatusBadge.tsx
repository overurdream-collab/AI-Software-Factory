type Status = 'ready' | 'blocked' | 'running';
const labels = { ready: 'جاهز', blocked: 'موقوف', running: 'قيد التنفيذ' } as const;
export function StatusBadge({status}: {status: Status}) {
  return <span role="status" aria-live="polite" dir="rtl" data-state={status} style={{paddingInline: '0.55em', lineHeight: 1.5}}>
    {labels[status]}
  </span>;
}
