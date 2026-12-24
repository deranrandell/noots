import { useLayoutEffect, useRef, useState } from 'react';
import { TOUR_STEPS, tourCardPosition } from '../lib/tour.js';

export default function Tour({
  open,
  sampleAlreadyCreated,
  onExit,
  onPrepareEditor,
  onStepChange,
}) {
  const dialogRef = useRef(null);
  const cardRef = useRef(null);
  const nextRef = useRef(null);
  const [index, setIndex] = useState(0);
  const [prepared, setPrepared] = useState(false);
  const [showingSample, setShowingSample] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [geometry, setGeometry] = useState({ target: null, card: { left: 16, top: 16 } });
  const step = TOUR_STEPS[index];

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (open && !dialog.open) {
      setIndex(0);
      setPrepared(false);
      setShowingSample(false);
      setError('');
      dialog.showModal();
    } else if (!open && dialog.open) dialog.close();
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return undefined;
    const selectors = Array.isArray(step.target) ? step.target : [step.target];
    const target = selectors
      .filter(Boolean)
      .map((selector) => document.querySelector(selector))
      .find((element) => element?.getClientRects().length);
    if (target?.getClientRects().length)
      target.scrollIntoView({ block: 'center', inline: 'nearest' });
    const measure = () => {
      const rect = target?.getClientRects().length ? target.getBoundingClientRect() : null;
      const visible = rect && rect.width > 0 && rect.height > 0 ? rect : null;
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const card = {
        width: cardRef.current?.offsetWidth || 360,
        height: cardRef.current?.scrollHeight || 220,
      };
      setGeometry({ target: visible, card: tourCardPosition(visible, viewport, card) });
    };
    measure();
    const frame = requestAnimationFrame(measure);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    if (target) observer?.observe(target);
    if (cardRef.current) observer?.observe(cardRef.current);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
      observer?.disconnect();
    };
  }, [open, index, step.target]);

  useLayoutEffect(() => {
    if (open) nextRef.current?.focus({ preventScroll: true });
  }, [open, index]);

  const moveTo = (nextIndex) => {
    onStepChange(TOUR_STEPS[nextIndex]);
    setIndex(nextIndex);
  };

  const next = async () => {
    if (index === TOUR_STEPS.length - 1) {
      onExit();
      return;
    }
    if (step.id === 'new' && !prepared) {
      setBusy(true);
      setError('');
      try {
        const result = await onPrepareEditor();
        setShowingSample(result.sample);
        setPrepared(true);
      } catch (failure) {
        setError(failure.message || 'Could not open the editor. Please try again.');
        setBusy(false);
        return;
      }
      setBusy(false);
    }
    moveTo(index + 1);
  };

  const spotlight = geometry.target && {
    top: Math.max(4, geometry.target.top - 6),
    left: Math.max(4, geometry.target.left - 6),
    width: geometry.target.width + 12,
    height: geometry.target.height + 12,
  };
  const description =
    step.id === 'new' && !sampleAlreadyCreated && !showingSample
      ? 'Use New for a fresh page. Next, we’ll create a sample note to explore the editor.'
      : step.body;

  return (
    <dialog
      id="tour-dialog"
      ref={dialogRef}
      aria-labelledby="tour-title"
      aria-describedby="tour-description"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onExit();
      }}
      onClose={() => {
        if (open) onExit();
      }}
    >
      {spotlight ? (
        <div className="tour-spotlight" style={spotlight} aria-hidden="true" />
      ) : (
        <div className="tour-shade" aria-hidden="true" />
      )}
      <div className="tour-card" ref={cardRef} style={geometry.card}>
        <span className="tour-progress">
          {step.section} · {index + 1} of {TOUR_STEPS.length}
        </span>
        <progress
          className="tour-progress-bar"
          max={TOUR_STEPS.length}
          value={index + 1}
          aria-label="Tour progress"
        />
        <h2 id="tour-title">{step.title}</h2>
        <p id="tour-description">{description}</p>
        {error && (
          <p className="tour-error" role="alert">
            {error}
          </p>
        )}
        <div className="tour-actions">
          <button type="button" onClick={onExit} disabled={busy}>
            Skip tour
          </button>
          <span className="tour-action-spacer" />
          {index > 0 && (
            <button type="button" onClick={() => moveTo(index - 1)} disabled={busy}>
              Back
            </button>
          )}
          <button ref={nextRef} className="primary" type="button" onClick={next} disabled={busy}>
            {busy ? 'Opening…' : index === TOUR_STEPS.length - 1 ? 'Finish' : 'Next'}
          </button>
        </div>
      </div>
    </dialog>
  );
}
