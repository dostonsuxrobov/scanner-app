import { useRef, useEffect, useCallback } from 'react';
import { Camera, Image as ImageIcon, Loader2 } from 'lucide-react';
import { Button } from './ui/button';
import { cn } from '../lib/utils';
import { useScannerStore } from '../store/scanner-store';
import { CropOverlay } from './crop-overlay';

export function DocumentViewer({ canvasRef, containerRef, viewerRef, fileInputRef, cameraInputRef }) {
  const activePage = useScannerStore((s) => s.activePage());
  const zoom = useScannerStore((s) => s.zoom);
  const batch = useScannerStore((s) => (s.batch && s.batch.pageId === s.activePageId ? s.batch : null)); // Scan All is at this page
  const isProcessing = useScannerStore((s) => s.isProcessing) || !!batch;
  const processingMessage = useScannerStore((s) => (s.isProcessing ? s.processingMessage : s.batch?.message));
  const activeTool = useScannerStore((s) => s.activeTool);
  const cropMode = useScannerStore((s) => s.cropMode);
  const brushColor = useScannerStore((s) => s.brushColor);
  const brushSize = useScannerStore((s) => s.brushSize);
  const paintMode = useScannerStore((s) => s.paintMode);
  const cloneSource = useScannerStore((s) => s.cloneSource);
  const setCloneSource = useScannerStore((s) => s.setCloneSource);
  const updatePage = useScannerStore((s) => s.updatePage);
  const pushPaintHistory = useScannerStore((s) => s.pushPaintHistory);
  const isPaintingRef = useRef(false);
  const panRef = useRef({ active: false, startX: 0, startY: 0, scrollX: 0, scrollY: 0 });
  const brushCursorRef = useRef(null);
  // Clone-stroke state: snapshot of the canvas at stroke start, source->dest offset, last stamped point
  const cloneStrokeRef = useRef({ snapshotCanvas: null, offsetX: 0, offsetY: 0, lastX: 0, lastY: 0 });

  // Draw active page to canvas
  useEffect(() => {
    if (!activePage || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    const img = new Image();
    img.onload = () => {
      canvas.width = activePage.width;
      canvas.height = activePage.height;
      ctx.drawImage(img, 0, 0);
      canvas.dataset.ready = 'true';
    };
    canvas.dataset.ready = 'false';
    img.src = activePage.src;
  }, [activePage?.src]);

  // Auto-fit zoom: when a page is opened, and as long as nobody zooms by hand,
  // whenever the page or the room for it changes size.
  const fittedRef = useRef({ id: null, zoom: null });
  useEffect(() => {
    const c = containerRef.current;
    if (!activePage || !c) return;
    const fit = () => {
      const fitted = fittedRef.current, { zoom: now, setZoom } = useScannerStore.getState();
      if (fitted.id === activePage.id && fitted.zoom !== now) return;
      const padding = 2 * parseFloat(getComputedStyle(c.firstElementChild).paddingLeft);
      const availW = c.clientWidth - padding;
      const availH = c.clientHeight - padding;
      if (availW <= 0 || availH <= 0) return;
      const scale = Math.min(availW / activePage.width, availH / activePage.height);
      const zoom = Math.floor(scale * 950) / 10;
      fittedRef.current = { id: activePage.id, zoom };
      if (zoom !== now) setZoom(zoom);
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(c);
    return () => watch.disconnect();
  }, [activePage?.id, activePage?.width, activePage?.height]);

  // Init crop points
  useEffect(() => {
    if (cropMode && activePage) {
      const { cropPoints: pts, zoom: now } = useScannerStore.getState();
      if (!pts) {
        const rect = { width: (activePage.width * now) / 100, height: (activePage.height * now) / 100 };
        const pad = Math.min(rect.width, rect.height) * 0.1;
        useScannerStore.getState().setCropPoints([
          { x: pad, y: pad },
          { x: rect.width - pad, y: pad },
          { x: rect.width - pad, y: rect.height - pad },
          { x: pad, y: rect.height - pad },
        ]);
      }
    }
  }, [cropMode, activePage]);

  // Zooming with the wheel or two fingers: the point under the cursor, or
  // between the fingers, stays under it.
  useEffect(() => {
    const container = containerRef.current;
    const viewer = viewerRef.current;
    if (!container || !viewer || !activePage) return;

    const zoomAround = (from, to, newZoom) => {
      const rect = viewer.getBoundingClientRect();
      const factor = newZoom / useScannerStore.getState().zoom;
      const left = to.x - (from.x - rect.left) * factor;
      const top = to.y - (from.y - rect.top) * factor;
      useScannerStore.getState().setZoom(newZoom);
      requestAnimationFrame(() => {
        const now = viewer.getBoundingClientRect();
        container.scrollLeft += now.left - left;
        container.scrollTop += now.top - top;
      });
    };

    const handleWheel = (e) => {
      if (useScannerStore.getState().activeTool === 'edit') return;
      e.preventDefault();

      const currentZoom = useScannerStore.getState().zoom;
      const factor = e.deltaY > 0 ? 1 / 1.1 : 1.1;
      const newZoom = Math.max(10, Math.min(400, Math.round(currentZoom * factor)));
      if (newZoom === currentZoom) return;

      const at = { x: e.clientX, y: e.clientY };
      zoomAround(at, at, newZoom);
    };

    let pinch = null;
    const between = ([a, b]) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2, apart: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) });
    const handleTouchStart = (e) => {
      const { activeTool: tool, zoom: now } = useScannerStore.getState();
      pinch = e.touches.length === 2 && tool !== 'paint' ? { at: between(e.touches), apart: between(e.touches).apart, zoom: now } : null;
    };
    const handleTouchMove = (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const at = between(e.touches);
      zoomAround(pinch.at, at, Math.max(5, Math.min(400, (pinch.zoom * at.apart) / pinch.apart)));
      pinch.at = at;
    };

    container.addEventListener('wheel', handleWheel, { passive: false });
    container.addEventListener('touchstart', handleTouchStart, { passive: true });
    container.addEventListener('touchmove', handleTouchMove, { passive: false });
    return () => {
      container.removeEventListener('wheel', handleWheel);
      container.removeEventListener('touchstart', handleTouchStart);
      container.removeEventListener('touchmove', handleTouchMove);
    };
  }, [activePage?.id]);

  // Right-drag pan — adjusts container scroll while right mouse is held
  useEffect(() => {
    if (!activePage) return;

    const handleMove = (e) => {
      if (!panRef.current.active) return;
      e.preventDefault();
      const container = containerRef.current;
      if (!container) return;
      container.scrollLeft = panRef.current.scrollX - (e.clientX - panRef.current.startX);
      container.scrollTop = panRef.current.scrollY - (e.clientY - panRef.current.startY);
    };
    const handleUp = (e) => {
      if (e.button === 2 && panRef.current.active) {
        panRef.current.active = false;
        document.body.style.cursor = '';
      }
    };
    window.addEventListener('mousemove', handleMove);
    window.addEventListener('mouseup', handleUp);
    return () => {
      window.removeEventListener('mousemove', handleMove);
      window.removeEventListener('mouseup', handleUp);
    };
  }, [activePage?.id]);

  const handlePanStart = useCallback((e) => {
    if (e.button !== 2) return;
    if (useScannerStore.getState().activeTool === 'edit') return;
    const container = containerRef.current;
    if (!container) return;
    e.preventDefault();
    panRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      scrollX: container.scrollLeft,
      scrollY: container.scrollTop,
    };
    document.body.style.cursor = 'grabbing';
  }, []);

  const handleContextMenu = useCallback((e) => {
    if (useScannerStore.getState().activeTool === 'edit') return;
    e.preventDefault();
  }, []);

  // Brush-size cursor preview — follows the mouse while paint tool is active
  useEffect(() => {
    if (activeTool !== 'paint' || cropMode || !activePage) return;
    const viewer = viewerRef.current;
    if (!viewer) return;

    const onMove = (e) => {
      const el = brushCursorRef.current;
      if (!el) return;
      const rect = viewer.getBoundingClientRect();
      el.style.left = e.clientX - rect.left + 'px';
      el.style.top = e.clientY - rect.top + 'px';
      el.style.display = 'block';
    };
    const onLeave = () => {
      if (brushCursorRef.current) brushCursorRef.current.style.display = 'none';
    };

    viewer.addEventListener('pointermove', onMove);
    viewer.addEventListener('pointerleave', onLeave);
    return () => {
      viewer.removeEventListener('pointermove', onMove);
      viewer.removeEventListener('pointerleave', onLeave);
    };
  }, [activeTool, cropMode, activePage?.id]);

  // Stamps a soft-edged circular region from the stroke-start snapshot onto the live canvas.
  // The source is `point + offset`; a radial gradient mask softens the edge so repeated stamps blend.
  const stampClone = useCallback((ctx, snapshot, x, y, radius, offsetX, offsetY) => {
    const size = Math.max(2, Math.ceil(radius * 2));
    const tmp = document.createElement('canvas');
    tmp.width = size;
    tmp.height = size;
    const tctx = tmp.getContext('2d');
    tctx.drawImage(snapshot, x + offsetX - radius, y + offsetY - radius, size, size, 0, 0, size, size);
    tctx.globalCompositeOperation = 'destination-in';
    const grad = tctx.createRadialGradient(radius, radius, radius * 0.4, radius, radius, radius);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    tctx.fillStyle = grad;
    tctx.fillRect(0, 0, size, size);
    ctx.drawImage(tmp, x - radius, y - radius);
  }, []);

  // Paint handlers
  const handleDrawStart = useCallback((e) => {
    if (e.button !== 0 || !e.isPrimary) return;
    if (activeTool !== 'paint' || cropMode || !activePage) return;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width;
    const sy = canvas.height / rect.height;
    const px = (e.clientX - rect.left) * sx;
    const py = (e.clientY - rect.top) * sy;

    // Alt+click in clone mode sets the source point instead of painting; so
    // does a finger's first tap, as a phone has no Alt key
    if (paintMode === 'clone' && (e.altKey || (e.pointerType === 'touch' && !useScannerStore.getState().cloneSource))) {
      setCloneSource({ x: px, y: py });
      return;
    }

    if (paintMode === 'clone') {
      const src = useScannerStore.getState().cloneSource;
      if (!src) return; // no source set, ignore
      // Snapshot current canvas as the clone source (so re-painting same area pulls original pixels)
      const snap = document.createElement('canvas');
      snap.width = canvas.width;
      snap.height = canvas.height;
      snap.getContext('2d').drawImage(canvas, 0, 0);
      cloneStrokeRef.current = {
        snapshotCanvas: snap,
        offsetX: src.x - px,
        offsetY: src.y - py,
        lastX: px,
        lastY: py,
      };
      pushPaintHistory(canvas.toDataURL('image/png'));
      const ctx = canvas.getContext('2d');
      stampClone(ctx, snap, px, py, (brushSize * sx) / 2, src.x - px, src.y - py);
      isPaintingRef.current = true;
      return;
    }

    // Brush mode (original behavior)
    pushPaintHistory(canvas.toDataURL('image/png'));
    const ctx = canvas.getContext('2d');
    ctx.beginPath();
    ctx.moveTo(px, py);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = brushColor;
    ctx.lineWidth = brushSize * sx;
    isPaintingRef.current = true;
  }, [activeTool, cropMode, activePage, brushColor, brushSize, paintMode, setCloneSource, stampClone, pushPaintHistory]);

  const handleDrawMove = useCallback((e) => {
    if (!isPaintingRef.current || !e.isPrimary) return;
    const canvas = canvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const sx = canvas.width / rect.width;
    const sy = canvas.height / rect.height;
    const px = (e.clientX - rect.left) * sx;
    const py = (e.clientY - rect.top) * sy;
    const ctx = canvas.getContext('2d');

    if (paintMode === 'clone') {
      const c = cloneStrokeRef.current;
      if (!c.snapshotCanvas) return;
      const radius = (brushSize * sx) / 2;
      // Interpolate stamps along the segment to avoid gaps on fast strokes
      const dx = px - c.lastX;
      const dy = py - c.lastY;
      const dist = Math.hypot(dx, dy);
      const step = Math.max(1, radius / 3);
      const steps = Math.max(1, Math.ceil(dist / step));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        stampClone(ctx, c.snapshotCanvas, c.lastX + dx * t, c.lastY + dy * t, radius, c.offsetX, c.offsetY);
      }
      c.lastX = px;
      c.lastY = py;
      return;
    }

    ctx.lineTo(px, py);
    ctx.stroke();
  }, [paintMode, brushSize, stampClone]);

  const handleDrawEnd = useCallback(() => {
    if (isPaintingRef.current) {
      isPaintingRef.current = false;
      cloneStrokeRef.current.snapshotCanvas = null;
      const newSrc = canvasRef.current.toDataURL('image/png');
      updatePage(activePage?.id, { src: newSrc });
    }
  }, [activePage?.id]);

  const displayW = activePage ? activePage.width * (zoom / 100) : 0;
  const displayH = activePage ? activePage.height * (zoom / 100) : 0;

  if (!activePage) {
    return (
      <main ref={containerRef} id="main-content" className="flex-1 min-h-0 min-w-0 bg-muted/10 bg-dot-pattern overflow-hidden flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 bg-muted rounded-2xl flex items-center justify-center mx-auto mb-4">
            <ImageIcon className="w-8 h-8 text-muted-foreground" />
          </div>
          <h3 className="text-lg font-semibold">No Document Selected</h3>
          <p className="text-sm text-muted-foreground mt-1 max-w-xs mx-auto">
            Upload a PDF or Image to start editing, enhancing, and exporting.
          </p>
          <div className="mt-4 flex flex-col items-center gap-2">
            <Button className="hidden touch:inline-flex w-44 h-11" onClick={() => cameraInputRef.current?.click()}>
              <Camera className="w-4 h-4 mr-2" /> Take Photo
            </Button>
            <Button className="touch:w-44 touch:h-11" onClick={() => fileInputRef.current?.click()}>
              Upload File
            </Button>
          </div>
          <p className="text-xs text-muted-foreground mt-2">Max 50MB per file · PDF limit: 100 pages</p>
        </div>
      </main>
    );
  }

  const showCloneCursor = activeTool === 'paint' && paintMode === 'clone' && !cropMode;
  const sourceLeftPct = cloneSource ? (cloneSource.x / activePage.width) * 100 : 0;
  const sourceTopPct = cloneSource ? (cloneSource.y / activePage.height) * 100 : 0;

  return (
    <main
      ref={containerRef}
      id="main-content"
      className="flex-1 min-h-0 min-w-0 bg-muted/10 bg-dot-pattern overflow-auto"
      style={{ touchAction: 'pan-x pan-y' }}
      onMouseDown={handlePanStart}
      onContextMenu={handleContextMenu}
    >
      <div
        className="w-max min-w-full min-h-full flex items-center justify-center p-3 wide:p-8 short:p-3"
      >
        <div
          ref={viewerRef}
          className="relative shadow-xl bg-white flex-shrink-0"
          style={{ width: displayW, height: displayH, touchAction: activeTool === 'paint' && !cropMode ? 'none' : undefined }}
          onPointerDown={handleDrawStart}
          onPointerMove={handleDrawMove}
          onPointerUp={handleDrawEnd}
          onPointerLeave={handleDrawEnd}
          onPointerCancel={handleDrawEnd}
        >
          <canvas
            ref={canvasRef}
            className={cn(
              'w-full h-full block',
              activeTool === 'paint' && !cropMode ? 'cursor-none' : 'cursor-default',
            )}
          />
          {activeTool === 'paint' && !cropMode && (
            <div
              ref={brushCursorRef}
              className="absolute rounded-full pointer-events-none z-20"
              style={{
                width: brushSize,
                height: brushSize,
                transform: 'translate(-50%, -50%)',
                backgroundColor: paintMode === 'clone' ? 'transparent' : brushColor + '66',
                border: '1.5px solid rgba(0,0,0,0.85)',
                boxShadow: 'inset 0 0 0 1.5px rgba(255,255,255,0.85)',
                display: 'none',
              }}
            />
          )}
          {showCloneCursor && cloneSource && (
            <div
              className="absolute pointer-events-none z-20"
              style={{
                left: `${sourceLeftPct}%`,
                top: `${sourceTopPct}%`,
                transform: 'translate(-50%, -50%)',
              }}
              aria-hidden
            >
              <svg width="22" height="22" viewBox="0 0 22 22" style={{ display: 'block', filter: 'drop-shadow(0 0 1px rgba(0,0,0,0.5))' }}>
                <circle cx="11" cy="11" r="8" fill="none" stroke="white" strokeWidth="2.5" />
                <circle cx="11" cy="11" r="8" fill="none" stroke="hsl(var(--primary))" strokeWidth="1.5" />
                <line x1="11" y1="0" x2="11" y2="6" stroke="white" strokeWidth="2.5" />
                <line x1="11" y1="0" x2="11" y2="6" stroke="hsl(var(--primary))" strokeWidth="1.5" />
                <line x1="11" y1="16" x2="11" y2="22" stroke="white" strokeWidth="2.5" />
                <line x1="11" y1="16" x2="11" y2="22" stroke="hsl(var(--primary))" strokeWidth="1.5" />
                <line x1="0" y1="11" x2="6" y2="11" stroke="white" strokeWidth="2.5" />
                <line x1="0" y1="11" x2="6" y2="11" stroke="hsl(var(--primary))" strokeWidth="1.5" />
                <line x1="16" y1="11" x2="22" y2="11" stroke="white" strokeWidth="2.5" />
                <line x1="16" y1="11" x2="22" y2="11" stroke="hsl(var(--primary))" strokeWidth="1.5" />
              </svg>
            </div>
          )}
          {isProcessing && (
            <div className="absolute inset-0 bg-white/50 backdrop-blur-[2px] flex items-center justify-center z-30">
              <div className="bg-white px-6 py-3 mx-2 rounded-3xl shadow-lg border flex items-center gap-3">
                <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
                <span className="text-sm font-medium">{processingMessage}</span>
              </div>
            </div>
          )}
          <CropOverlay viewerRef={viewerRef} />
        </div>
      </div>
    </main>
  );
}
