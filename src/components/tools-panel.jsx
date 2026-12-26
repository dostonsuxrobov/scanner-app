import { ScanLine, Crop, Paintbrush, Download, ChevronRight, ChevronLeft, RotateCcw } from 'lucide-react';
import { Button } from './ui/button';
import { Separator } from './ui/button';
import { cn } from '../lib/utils';
import { useScannerStore } from '../store/scanner-store';
import { EnhanceTool } from './tools/enhance-tool';
import { CropTool } from './tools/crop-tool';
import { PaintTool } from './tools/paint-tool';
import { ExportTool } from './tools/export-tool';

const TABS = [
  { id: 'enhance', icon: ScanLine, label: 'Scan' },
  { id: 'edit', icon: Crop, label: 'Edit' },
  { id: 'paint', icon: Paintbrush, label: 'Paint' },
  { id: 'export', icon: Download, label: 'Export' },
];

// Beside the page on a wide screen, where it can be folded away; below it on a
// phone, with the tabs at the bottom, within reach of the thumb.
export function ToolsPanel({ onScan, onScanAll, onBlackAndWhite, onStepBack, onResetAll, onExecuteCrop, onUndo, onClearPaint, onExport, onExportAll, onShare }) {
  const rightPanelOpen = useScannerStore((s) => s.rightPanelOpen);
  const setRightPanelOpen = useScannerStore((s) => s.setRightPanelOpen);
  const activeTool = useScannerStore((s) => s.activeTool);
  const setActiveTool = useScannerStore((s) => s.setActiveTool);
  const activePage = useScannerStore((s) => s.activePage());

  return (
    <aside className={cn('bg-background border-t wide:border-t-0 wide:border-l flex flex-col shrink-0 w-full transition-all duration-300', rightPanelOpen ? 'wide:w-80 short:w-60' : 'wide:w-14')}>
      <div className="hidden wide:flex h-12 border-b items-center px-2 justify-between">
        {rightPanelOpen && <span className="font-semibold text-sm px-2">Tools</span>}
        <Button variant="ghost" size="icon" onClick={() => setRightPanelOpen(!rightPanelOpen)} aria-label={rightPanelOpen ? 'Collapse' : 'Expand'}>
          {rightPanelOpen ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
        </Button>
      </div>
      <div className="flex-1 min-h-0 flex flex-col-reverse wide:block wide:overflow-y-auto">
        <div className={cn('grid gap-1 p-2 grid-cols-4 border-t wide:border-t-0', !rightPanelOpen && 'wide:grid-cols-1')}>
          {TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => setActiveTool(t.id)}
              className={cn(
                'flex flex-col items-center justify-center gap-1 rounded-md py-2 px-1 text-[10px] font-medium transition-colors uppercase focus:outline-none focus:ring-2 focus:ring-ring',
                activeTool === t.id ? 'bg-secondary text-secondary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              <t.icon className="w-4 h-4" />
              <span className={cn(!rightPanelOpen && 'wide:hidden')}>{t.label}</span>
            </button>
          ))}
        </div>
        <Separator className="hidden wide:block" />
        {activePage && (
          <div className={cn('p-3 space-y-2 max-h-[42dvh] overflow-y-auto wide:p-4 wide:space-y-4 wide:max-h-none wide:overflow-visible', !rightPanelOpen && 'wide:hidden')}>
            {activeTool === 'enhance' && <EnhanceTool onScan={onScan} onScanAll={onScanAll} onBlackAndWhite={onBlackAndWhite} onStepBack={onStepBack} />}
            {activeTool === 'edit' && <CropTool onExecuteCrop={onExecuteCrop} />}
            {activeTool === 'paint' && <PaintTool onUndo={onUndo} onClearAll={onClearPaint} />}
            {activeTool === 'export' && <ExportTool onExport={onExport} onExportAll={onExportAll} onShare={onShare} />}
            <Separator className="hidden wide:block" />
            <Button variant="outline" className="w-full" onClick={onResetAll}>
              <RotateCcw className="w-4 h-4 mr-2" /> Reset to Original
            </Button>
          </div>
        )}
        {rightPanelOpen && !activePage && (
          <div className="hidden wide:block p-8 text-center text-xs text-muted-foreground">Select a page to view tools.</div>
        )}
      </div>
    </aside>
  );
}
