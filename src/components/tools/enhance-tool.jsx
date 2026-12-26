import { Undo2 } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '../../lib/utils';
import { offersScanAll, unscanned } from '../../lib/scan-all';
import { useScannerStore } from '../../store/scanner-store';

export function EnhanceTool({ onScan, onScanAll, onBlackAndWhite, onStepBack }) {
  const isProcessing = useScannerStore((s) => s.isProcessing);
  const pages = useScannerStore((s) => s.pages);
  const batch = useScannerStore((s) => s.batch);
  const showAll = batch || offersScanAll(pages);
  const enhanceHistory = useScannerStore((s) => s.enhanceHistory);

  return (
    <div className="grid grid-cols-2 gap-2 wide:grid-cols-1 wide:gap-4">
      <Button className={cn('w-full h-11 wide:h-9 wide:col-span-1', !showAll && 'col-span-2')} onClick={onScan} disabled={isProcessing || !!batch}>
        Scan
      </Button>
      {showAll && (
        <Button className="w-full h-11 wide:h-9" variant={batch ? 'outline' : 'default'} onClick={onScanAll} disabled={batch ? batch.stopping : isProcessing}>
          {!batch ? `Scan All (${unscanned(pages).length})` : batch.stopping ? 'Stopping...' : 'Stop'}
        </Button>
      )}
      {batch && <p className="col-span-2 wide:col-span-1 text-xs text-center text-muted-foreground tabular-nums">{batch.message}</p>}
      <Button variant="secondary" className="w-full h-10 wide:h-9" onClick={onBlackAndWhite} disabled={isProcessing}>
        B&amp;W
      </Button>
      <Button
        variant="outline"
        className="w-full h-10 wide:h-9"
        onClick={onStepBack}
        disabled={isProcessing || enhanceHistory.length === 0}
      >
        <Undo2 className="w-4 h-4 mr-2" /> Step Back
      </Button>
    </div>
  );
}
