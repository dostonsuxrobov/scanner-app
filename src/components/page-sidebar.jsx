import { Camera, Loader2, RotateCcw, RotateCw, Plus, Trash2 } from 'lucide-react';
import { Button } from './ui/button';
import { cn } from '../lib/utils';
import { useScannerStore } from '../store/scanner-store';

// A column of pages on a wide screen; on a phone, a strip above the page.
export function PageSidebar({ fileInputRef, cameraInputRef, onRotateLeft, onRotateRight }) {
  const pages = useScannerStore((s) => s.pages);
  const activePageId = useScannerStore((s) => s.activePageId);
  const scanningId = useScannerStore((s) => s.batch?.pageId);
  const setActivePageId = useScannerStore((s) => s.setActivePageId);
  const activePage = useScannerStore((s) => s.activePage());
  const setDialog = useScannerStore((s) => s.setDialog);
  const deleteAllPages = useScannerStore((s) => s.deleteAllPages);
  const deletePage = useScannerStore((s) => s.deletePage);

  const handleDeleteAll = () => {
    if (pages.length === 0) return;
    setDialog({
      open: true,
      title: 'Delete All Pages',
      description: `Are you sure you want to delete all ${pages.length} page(s)? This action cannot be undone.`,
      variant: 'destructive',
      onConfirm: deleteAllPages,
    });
  };

  const handleDeletePage = (e, page) => {
    e.stopPropagation();
    setDialog({
      open: true,
      title: 'Delete Page',
      description: `Are you sure you want to delete "${page.name}"?`,
      variant: 'destructive',
      onConfirm: () => deletePage(page.id),
    });
  };

  return (
    <aside className={cn('shrink-0 border-b bg-muted/10 flex-col wide:flex wide:w-64 wide:border-b-0 wide:border-r short:w-36', pages.length ? 'flex' : 'hidden')}>
      <div className="px-3 py-1 wide:p-4 short:p-2 wide:border-b">
        <div className="hidden wide:flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">Documents</span>
          <span className="text-xs text-muted-foreground">{pages.length} Pages</span>
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="h-9 w-9 wide:h-7 wide:w-7" onClick={onRotateLeft} disabled={!activePage} aria-label="Rotate left">
            <RotateCcw className="w-4 h-4 wide:w-3.5 wide:h-3.5" />
          </Button>
          <Button variant="ghost" size="icon" className="h-9 w-9 wide:h-7 wide:w-7" onClick={onRotateRight} disabled={!activePage} aria-label="Rotate right">
            <RotateCw className="w-4 h-4 wide:w-3.5 wide:h-3.5" />
          </Button>
          <div className="flex-1" />
          <Button variant="ghost" size="icon" className="hidden touch:inline-flex h-9 w-9 wide:h-7 wide:w-7" onClick={() => cameraInputRef.current?.click()} aria-label="Take a photo">
            <Camera className="w-4 h-4 wide:w-3.5 wide:h-3.5" />
          </Button>
          <Button variant="ghost" size="icon" className="h-9 w-9 wide:h-7 wide:w-7" onClick={() => fileInputRef.current?.click()} aria-label="Add pages">
            <Plus className="w-4 h-4 wide:w-3.5 wide:h-3.5" />
          </Button>
          <Button variant="ghost" size="icon" className="h-9 w-9 wide:h-7 wide:w-7 text-muted-foreground hover:text-destructive hover:bg-destructive/10" onClick={handleDeleteAll} disabled={pages.length === 0} aria-label="Delete all">
            <Trash2 className="w-4 h-4 wide:w-3.5 wide:h-3.5" />
          </Button>
        </div>
      </div>
      <div className={cn('gap-3 overflow-x-auto px-3 pb-2 wide:flex wide:flex-1 wide:flex-col wide:gap-4 wide:overflow-x-visible wide:overflow-y-auto wide:p-4 short:p-2', pages.length > 1 ? 'flex' : 'hidden')}>
        {pages.map((page, idx) => (
          <div
            key={page.id}
            onClick={() => setActivePageId(page.id)}
            tabIndex={0}
            role="listitem"
            aria-selected={activePageId === page.id}
            className={cn(
              'group relative shrink-0 w-16 wide:w-full aspect-[3/4] border-2 rounded-lg overflow-hidden cursor-pointer transition-all hover:border-primary/50 focus:outline-none focus:ring-2 focus:ring-ring',
              activePageId === page.id ? 'border-primary ring-2 ring-primary/10' : 'border-border bg-white',
            )}
          >
            <img src={page.src} className="w-full h-full object-cover" alt={`Page ${idx + 1}`} />
            {scanningId === page.id && (
              <div className="absolute inset-0 bg-white/60 flex items-center justify-center">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
            )}
            <div className={cn('absolute top-0.5 right-0.5 wide:top-2 wide:right-2 transition-opacity wide:opacity-0 wide:group-hover:opacity-100 touch:opacity-100', activePageId !== page.id && 'touch:hidden')}>
              <Button variant="destructive" size="icon" className="h-6 w-6" onClick={(e) => handleDeletePage(e, page)} aria-label="Delete page">
                <Trash2 className="w-3 h-3" />
              </Button>
            </div>
            <div className="absolute bottom-0 inset-x-0 bg-background/90 border-t p-1 text-center text-[10px] font-medium text-muted-foreground truncate px-2">
              {idx + 1}<span className="hidden wide:inline">. {page.name}</span>
            </div>
          </div>
        ))}
        {pages.length === 0 && (
          <div className="text-center p-8 border-2 border-dashed rounded-lg border-muted-foreground/25">
            <p className="text-sm text-muted-foreground">No pages</p>
          </div>
        )}
      </div>
    </aside>
  );
}