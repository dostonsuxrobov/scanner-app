import { FileText, Image as ImageIcon, Share2 } from 'lucide-react';
import { Button } from '../ui/button';
import { Separator } from '../ui/button';
import { useScannerStore } from '../../store/scanner-store';
import { canShare } from '../../lib/export-pdf';

export function ExportTool({ onExport, onExportAll, onShare }) {
  const pages = useScannerStore((s) => s.pages);
  const isProcessing = useScannerStore((s) => s.isProcessing);
  const scanningAll = useScannerStore((s) => !!s.batch);

  return (
    <div className="space-y-3 wide:space-y-4">
      {canShare() && (
        <Button className="hidden touch:inline-flex w-full h-11" onClick={onShare} disabled={isProcessing || scanningAll}>
          <Share2 className="w-4 h-4 mr-2" /> Share as PDF{pages.length > 1 && ` (${pages.length} pages)`}
        </Button>
      )}
      <div className="grid grid-cols-3 gap-3">
        {[
          { type: 'pdf', icon: <FileText className="w-6 h-6 text-red-500" />, label: 'PDF' },
          { type: 'png', icon: <ImageIcon className="w-6 h-6 text-green-500" />, label: 'PNG' },
          { type: 'jpg', icon: <ImageIcon className="w-6 h-6 text-blue-500" />, label: 'JPG' },
        ].map((item) => (
          <button key={item.type} onClick={() => onExport(item.type)} className="flex flex-col items-center justify-center p-2 wide:p-4 rounded-lg border bg-card hover:bg-accent transition-colors gap-2 focus:outline-none focus:ring-2 focus:ring-ring">
            {item.icon}
            <span className="text-xs font-medium">{item.label}</span>
          </button>
        ))}
      </div>
      {pages.length > 1 && (
        <>
          <Separator />
          <div>
            <h3 className="font-medium text-sm mb-1">Export All Pages</h3>
            <p className="text-xs text-muted-foreground mb-3">Combine all pages into a single PDF.</p>
            <Button className="w-full" onClick={onExportAll} disabled={isProcessing || scanningAll}>
              <FileText className="w-4 h-4 mr-2" /> Export All as PDF ({pages.length} pages)
            </Button>
          </div>
        </>
      )}
    </div>
  );
}