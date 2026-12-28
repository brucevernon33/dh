'use client';

import { Button } from '@dh/ui';

export function PrintButton() {
  return (
    <Button variant="outline" className="print:hidden" onClick={() => window.print()}>
      Print or save as PDF
    </Button>
  );
}
