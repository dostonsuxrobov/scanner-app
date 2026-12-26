import { Undo2 } from 'lucide-react';
import { Button } from '../ui/button';
import { useScannerStore } from '../../store/scanner-store';

export function EnhanceTool({ onScan, onBlackAndWhite, onStepBack }) {
  const isProcessing = useScannerStore((s) => s.isProcessing);
  const enhanceHistory = useScannerStore((s) => s.enhanceHistory);

  return (
    <div className="grid grid-cols-2 gap-2 wide:grid-cols-1 wide:gap-4">
      <Button className="w-full h-11 wide:h-9 col-span-2 wide:col-span-1" onClick={onScan} disabled={isProcessing}>
        Scan
      </Button>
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
