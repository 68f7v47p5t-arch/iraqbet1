import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Brain,
  Dices,
  Lightbulb,
  Maximize2,
  Minimize2,
  RotateCcw,
  RotateCw,
  Trophy,
  Undo2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  applyBgMoveLocal,
  chooseBestMoveSequence,
  computeValidBgMovesLocal,
  getSmartMoveHint,
  rollOpeningDiceLocal,
  type AiDifficulty,
  type SmartHint,
} from '../lib/backgammonAdvisor';
import { soundEngine } from '../lib/backgammonAudio';
import type { BackgammonState, BgColor } from '../lib/onlineApi';
import { Backgammon3DStage, computePipCount } from './Backgammon3DStage';

interface PracticeBackgammonArenaProps {
  onExit: () => void;
  onToast: (text: string, type?: 'info' | 'success' | 'error') => void;
}

const DIFF_LABELS: Record<AiDifficulty, string> = {
  easy: 'سهل',
  medium: 'متوسط',
  hard: 'خبير',
};

export function PracticeBackgammonArena({ onExit, onToast }: PracticeBackgammonArenaProps) {
  const [difficulty, setDifficulty] = useState<AiDifficulty>('hard');
  const [bg, setBg] = useState<BackgammonState>(() => rollOpeningDiceLocal());
  const [turn, setTurn] = useState<BgColor>(() => bg.openingRoll?.winner ?? 'white');
  const [winner, setWinner] = useState<BgColor | null>(null);
  const [undoStack, setUndoStack] = useState<BackgammonState[]>([]);
  const [hint, setHint] = useState<SmartHint | null>(null);
  const [bgFullscreen, setBgFullscreen] = useState(true);
  const [forceRotate, setForceRotate] = useState(true);
  const [bgMuted, setBgMuted] = useState(() => soundEngine.isMuted());
  const [aiThinking, setAiThinking] = useState(false);
  const [viewportSize, setViewportSize] = useState(() => {
    if (typeof window === 'undefined') return { w: 1024, h: 768 };
    const vv = window.visualViewport;
    return { w: Math.round(vv?.width ?? window.innerWidth), h: Math.round(vv?.height ?? window.innerHeight) };
  });

  const aiTimerRef = useRef<number | null>(null);
  const myColor: BgColor = 'white';
  const aiColor: BgColor = 'black';
  const isMyTurn = !winner && turn === myColor;

  const clearAiTimer = useCallback(() => {
    if (aiTimerRef.current !== null) {
      window.clearTimeout(aiTimerRef.current);
      aiTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const updateSize = () => {
      const vv = window.visualViewport;
      setViewportSize({
        w: Math.round(vv?.width ?? window.innerWidth),
        h: Math.round(vv?.height ?? window.innerHeight),
      });
    };
    updateSize();
    window.addEventListener('resize', updateSize);
    window.addEventListener('orientationchange', updateSize);
    window.visualViewport?.addEventListener('resize', updateSize);
    return () => {
      window.removeEventListener('resize', updateSize);
      window.removeEventListener('orientationchange', updateSize);
      window.visualViewport?.removeEventListener('resize', updateSize);
    };
  }, []);

  useEffect(() => {
    if (!bgFullscreen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [bgFullscreen]);

  const startNewGame = useCallback(() => {
    clearAiTimer();
    setAiThinking(false);
    setHint(null);
    setWinner(null);
    setUndoStack([]);
    const fresh = rollOpeningDiceLocal();
    setBg(fresh);
    setTurn(fresh.openingRoll?.winner ?? 'white');
  }, [clearAiTimer]);

  const passTurnTo = useCallback((state: BackgammonState, nextColor: BgColor, statusText: string) => {
    setHint(null);
    setUndoStack([]);
    setBg({
      ...state,
      openingRoll: state.openingRoll?.active
        ? { ...state.openingRoll, active: false }
        : state.openingRoll,
      remainingDice: [],
      validMoves: [],
      needsRoll: true,
      canUndo: false,
      statusText,
    });
    setTurn(nextColor);
  }, []);

  // Player rolls dice
  const handlePlayerRoll = useCallback(() => {
    if (winner || turn !== myColor || !bg.needsRoll) return;
    setHint(null);
    setUndoStack([]);
    const d1 = 1 + Math.floor(Math.random() * 6);
    const d2 = 1 + Math.floor(Math.random() * 6);
    const nextBase: BackgammonState = {
      ...bg,
      openingRoll: null,
      dice: [d1, d2],
      remainingDice: d1 === d2 ? [d1, d1, d1, d1] : [d1, d2],
      rollId: bg.rollId + 1,
      needsRoll: false,
      canUndo: false,
    };
    const moves = computeValidBgMovesLocal(nextBase, myColor);
    if (moves.length === 0) {
      passTurnTo(nextBase, aiColor, `لا توجد نقلات متاحة (${d1}-${d2}) — دور الذكاء`);
      return;
    }
    setBg({
      ...nextBase,
      validMoves: moves,
      statusText: d1 === d2 ? `دبل ${d1}! لديك 4 نقلات` : `النرد: ${d1} و ${d2}`,
    });
  }, [winner, turn, myColor, aiColor, bg, passTurnTo]);

  // Player makes a move
  const handlePlayerMove = useCallback(
    (from: number | 'bar', to: number | 'off') => {
      if (winner || turn !== myColor || bg.needsRoll) return;
      const legal = bg.validMoves.find((mv) => mv.from === from && mv.to === to);
      if (!legal) return;

      setHint(null);
      setUndoStack((prev) => [...prev, bg]);

      const { next, hit } = applyBgMoveLocal(bg, myColor, legal);
      if (next.borneOff[myColor] >= 15) {
        setBg({
          ...next,
          needsRoll: false,
          validMoves: [],
          canUndo: false,
          statusText: 'مبروك! فزت على الذكاء الاصطناعي',
        });
        setUndoStack([]);
        setWinner(myColor);
        soundEngine.playWin();
        onToast('مبروك الفوز في التدريب!', 'success');
        return;
      }

      if (next.remainingDice.length === 0) {
        passTurnTo(next, aiColor, hit ? 'ضربة! دور الذكاء الآن' : 'دور الذكاء الآن...');
        return;
      }
      if (next.validMoves.length === 0) {
        passTurnTo(next, aiColor, 'لا توجد نقلات متبقية — دور الذكاء');
        return;
      }

      setBg({
        ...next,
        canUndo: true,
        statusText: hit
          ? `ضربة ناجحة! متبقي ${next.remainingDice.join(' , ')}`
          : `متبقي: ${next.remainingDice.join(' , ')}`,
      });
    },
    [winner, turn, myColor, aiColor, bg, passTurnTo, onToast]
  );

  // Player undo
  const handleUndo = useCallback(() => {
    if (undoStack.length === 0 || winner || turn !== myColor) return;
    soundEngine.playCheckerPick();
    setHint(null);
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((s) => s.slice(0, -1));
    setBg({
      ...prev,
      canUndo: undoStack.length > 1,
      statusText: `تم التراجع عن الخطوة — متبقي: ${prev.remainingDice.join(' , ')}`,
    });
  }, [undoStack, winner, turn, myColor]);

  // Smart Hint toggle
  const handleHint = useCallback(() => {
    if (winner || !isMyTurn || bg.needsRoll) return;
    if (hint) {
      setHint(null);
      return;
    }
    const best = getSmartMoveHint(bg, myColor);
    if (best) {
      soundEngine.playCheckerPick();
      setHint(best);
      onToast(`تلميح ذكي: ${best.reason}`, 'info');
    }
  }, [winner, isMyTurn, bg, hint, myColor, onToast]);

  // Automatic Smart AI Turn Execution (step-by-step animated moves!)
  useEffect(() => {
    if (winner || turn !== aiColor) return;
    clearAiTimer();
    setAiThinking(true);

    const runStep = (current: BackgammonState, planned: typeof current.validMoves) => {
      aiTimerRef.current = window.setTimeout(() => {
        if (planned.length === 0) {
          passTurnTo(current, myColor, 'دورك الآن — ارمِ النرد');
          setAiThinking(false);
          return;
        }
        const [mv, ...rest] = planned;
        const { next, hit } = applyBgMoveLocal(current, aiColor, mv);
        if (next.borneOff[aiColor] >= 15) {
          setBg({
            ...next,
            needsRoll: false,
            validMoves: [],
            canUndo: false,
            statusText: 'فاز الذكاء الاصطناعي بهذه الجولة!',
          });
          setWinner(aiColor);
          setAiThinking(false);
          soundEngine.playLose();
          return;
        }
        setBg({
          ...next,
          canUndo: false,
          statusText: hit ? 'الذكاء أكل حجراً!' : 'الذكاء يلعب...',
        });
        runStep(next, rest);
      }, 620);
    };

    if (bg.needsRoll) {
      aiTimerRef.current = window.setTimeout(() => {
        const d1 = 1 + Math.floor(Math.random() * 6);
        const d2 = 1 + Math.floor(Math.random() * 6);
        const rolled: BackgammonState = {
          ...bg,
          openingRoll: null,
          dice: [d1, d2],
          remainingDice: d1 === d2 ? [d1, d1, d1, d1] : [d1, d2],
          rollId: bg.rollId + 1,
          needsRoll: false,
          canUndo: false,
        };
        const moves = computeValidBgMovesLocal(rolled, aiColor);
        rolled.validMoves = moves;
        if (moves.length === 0) {
          rolled.statusText = `الذكاء رمى (${d1}-${d2}) ولا توجد نقلة — دورك`;
          passTurnTo(rolled, myColor, rolled.statusText);
          setAiThinking(false);
          return;
        }
        setBg({
          ...rolled,
          statusText: d1 === d2 ? `الذكاء رمى دبل ${d1}` : `الذكاء رمى ${d1} و ${d2}`,
        });
        const seq = chooseBestMoveSequence(rolled, aiColor, difficulty);
        runStep(rolled, seq);
      }, 700);
    } else {
      const seq = chooseBestMoveSequence(bg, aiColor, difficulty);
      runStep(bg, seq);
    }

    return clearAiTimer;
  }, [turn, winner, aiColor, myColor, difficulty]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => clearAiTimer, [clearAiTimer]);

  const myPips = computePipCount(bg, myColor);
  const aiPips = computePipCount(bg, aiColor);
  const isPortrait = viewportSize.h > viewportSize.w;
  const useCssRotate = bgFullscreen && isPortrait && forceRotate;

  const renderTopControls = (compact: boolean) => (
    <div className="flex items-center gap-1.5 shrink-0">
      <button
        type="button"
        onClick={() => {
          const next = soundEngine.toggleMuted();
          setBgMuted(next);
        }}
        className={`${compact ? 'h-8 w-8' : 'h-9 w-9'} rounded-lg bg-white/10 hover:bg-white/20 text-amber-200 inline-flex items-center justify-center`}
        title={bgMuted ? 'تشغيل الصوت' : 'كتم الصوت'}
      >
        {bgMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
      </button>

      {isMyTurn && !bg.needsRoll && bg.validMoves.length > 0 && (
        <button
          type="button"
          onClick={handleHint}
          className={`${compact ? 'h-8 px-2' : 'h-9 px-3'} rounded-lg border text-[11px] font-black inline-flex items-center gap-1 ${
            hint
              ? 'bg-yellow-400/30 border-yellow-300 text-yellow-100'
              : 'bg-sky-500/20 hover:bg-sky-500/35 border-sky-400/50 text-sky-100'
          }`}
          title="تلميح ذكي"
        >
          <Lightbulb className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">تلميح</span>
        </button>
      )}

      {isMyTurn && !bg.needsRoll && undoStack.length > 0 && (
        <button
          type="button"
          onClick={handleUndo}
          className={`${compact ? 'h-8 px-2' : 'h-9 px-3'} rounded-lg bg-amber-500/25 hover:bg-amber-500/40 border border-amber-300/60 text-amber-100 text-[11px] font-black inline-flex items-center gap-1`}
          title="تراجع"
        >
          <Undo2 className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">تراجع</span>
        </button>
      )}

      {isMyTurn && bg.needsRoll && (
        <button
          type="button"
          onClick={handlePlayerRoll}
          className={`${compact ? 'h-8 px-3' : 'h-9 px-4'} rounded-lg crash-orange-btn text-white text-xs font-black inline-flex items-center gap-1.5`}
        >
          <Dices className="w-3.5 h-3.5" />
          <span>ارمِ النرد</span>
        </button>
      )}

      <button
        type="button"
        onClick={startNewGame}
        className={`${compact ? 'h-8 w-8' : 'h-9 px-2.5'} rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 inline-flex items-center justify-center gap-1 text-[11px] font-bold`}
        title="جولة جديدة"
      >
        <RotateCcw className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  if (bgFullscreen) {
    return (
      <div className="fixed inset-0 z-[90] bg-[#1e0a04] overflow-hidden">
        <div
          className="flex flex-col bg-gradient-to-b from-[#2c0e07] via-[#1c0804] to-[#120502]"
          style={
            useCssRotate
              ? {
                  position: 'fixed',
                  top: '50%',
                  left: '50%',
                  width: `${viewportSize.h}px`,
                  height: `${viewportSize.w}px`,
                  transform: 'translate(-50%, -50%) rotate(90deg)',
                  transformOrigin: 'center center',
                  paddingLeft: 'env(safe-area-inset-top)',
                  paddingRight: 'env(safe-area-inset-bottom)',
                }
              : {
                  width: '100%',
                  height: '100%',
                }
          }
        >
          {/* Slim Top Bar */}
          <div className="shrink-0 h-12 px-2.5 bg-[#1a0804]/95 border-b border-amber-500/25 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              <button
                type="button"
                onClick={() => setBgFullscreen(false)}
                className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/20 text-amber-200 inline-flex items-center justify-center shrink-0"
                title="تصغير"
              >
                <Minimize2 className="w-3.5 h-3.5" />
              </button>
              {isPortrait && (
                <button
                  type="button"
                  onClick={() => setForceRotate((v) => !v)}
                  className="h-8 w-8 rounded-lg bg-white/10 hover:bg-white/20 text-sky-200 inline-flex items-center justify-center shrink-0"
                  title="تدوير"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
              )}
              <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-black/35 border border-sky-400/40 min-w-0">
                <span className="w-3 h-3 rounded-full bg-[#e8c68e] border border-amber-200 shrink-0" />
                <span className="text-[11px] font-black text-white truncate">أنت</span>
                <span className="text-[10px] font-mono text-amber-300 tabular-nums" dir="ltr">
                  {bg.borneOff[myColor]}/15 · {myPips}p
                </span>
              </div>
              <div className="flex items-center gap-1 px-1.5 py-1 rounded-lg bg-black/35 border border-white/10 text-[10px] font-bold text-slate-300 shrink-0">
                <Brain className="w-3 h-3 text-purple-300" />
                <span className="font-mono text-amber-200 tabular-nums" dir="ltr">
                  {bg.borneOff[aiColor]}/15 · {aiPips}p
                </span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {winner ? (
                <span className={`text-xs font-black ${winner === myColor ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {winner === myColor ? 'فزت!' : 'فاز الذكاء'}
                </span>
              ) : aiThinking ? (
                <span className="text-[11px] font-bold text-amber-200 hidden sm:inline">
                  الذكاء يفكر...
                </span>
              ) : hint ? (
                <span className="text-[11px] font-bold text-yellow-300 hidden md:inline truncate max-w-[210px]">
                  {hint.reason}
                </span>
              ) : null}
              {renderTopControls(true)}
              <button
                type="button"
                onClick={onExit}
                className="h-8 px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/35 text-rose-200 text-[11px] font-black inline-flex items-center gap-1"
              >
                <X className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">خروج</span>
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 p-1.5 flex items-center justify-center relative">
            <Backgammon3DStage
              state={bg}
              myColor={myColor}
              isMyTurn={isMyTurn}
              disabled={Boolean(winner) || aiThinking}
              onMove={handlePlayerMove}
              onRoll={handlePlayerRoll}
              hint={hint}
              isFullscreen
            />
            {winner && (
              <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4">
                <div className="w-full max-w-sm rounded-2xl bg-[#160904]/95 border border-amber-400/50 shadow-2xl p-5 text-center space-y-4">
                  <div
                    className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center border ${
                      winner === myColor
                        ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                        : 'bg-rose-500/20 border-rose-400/45 text-rose-300'
                    }`}
                  >
                    <Trophy className="w-7 h-7" />
                  </div>
                  <div className="space-y-1">
                    <h3
                      className={`text-xl font-black ${
                        winner === myColor ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {winner === myColor ? 'مبروك الفوز!' : 'حظ أوفر في المرة القادمة'}
                    </h3>
                    <p className="text-xs text-slate-300">
                      {winner === myColor
                        ? 'أحسنت! تمكنت من الفوز على الذكاء الاصطناعي.'
                        : 'فاز الذكاء الاصطناعي بهذه الجولة — جرّب مرة أخرى.'}
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={startNewGame}
                      className="crash-orange-btn text-white text-xs font-black px-5 py-2.5 rounded-xl inline-flex items-center gap-1.5"
                    >
                      <RotateCcw className="w-4 h-4" />
                      <span>إعادة المباراة</span>
                    </button>
                    <button
                      type="button"
                      onClick={onExit}
                      className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-bold"
                    >
                      العودة للصالة
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="studio-frame rounded-2xl p-3.5 sm:px-5 flex items-center justify-between gap-3 flex-wrap">
        <div className="min-w-0 space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1 text-xs font-black text-purple-300">
              <Brain className="w-4 h-4" />
              تدريب مجاني ضد الذكاء · بدون رهان
            </span>
            <div className="inline-flex rounded-lg overflow-hidden border border-white/15 text-[11px]">
              {(['easy', 'medium', 'hard'] as AiDifficulty[]).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDifficulty(lvl)}
                  className={`px-2 py-0.5 font-bold transition-colors ${
                    difficulty === lvl
                      ? 'bg-purple-600 text-white'
                      : 'bg-navy-950 text-slate-300 hover:bg-navy-800'
                  }`}
                >
                  {DIFF_LABELS[lvl]}
                </button>
              ))}
            </div>
          </div>
          <div className="text-xs font-bold text-amber-200 flex items-center gap-2 flex-wrap">
            <span>{bg.statusText || (isMyTurn ? 'دورك الآن' : 'دور الذكاء')}</span>
            <span className="font-mono text-slate-300 tabular-nums" dir="ltr">
              Pips: {myPips} vs {aiPips}
            </span>
          </div>
          {hint && (
            <div className="text-xs font-black text-yellow-300">
              💡 {hint.reason}
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {renderTopControls(false)}
          <button
            type="button"
            onClick={() => setBgFullscreen(true)}
            className="h-9 px-3 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/45 text-amber-200 text-xs font-black inline-flex items-center gap-1.5"
          >
            <Maximize2 className="w-3.5 h-3.5" />
            <span>ملء الشاشة</span>
          </button>
          <button
            type="button"
            onClick={onExit}
            className="h-9 px-3 rounded-lg bg-navy-950 hover:bg-navy-800 border border-white/15 text-slate-200 text-xs font-bold inline-flex items-center gap-1"
          >
            <X className="w-3.5 h-3.5" />
            <span>الصالة</span>
          </button>
        </div>
      </div>

      <div className="relative rounded-2xl bg-[#1a0804] border border-amber-500/25 p-2 sm:p-3 shadow-2xl">
        <Backgammon3DStage
          state={bg}
          myColor={myColor}
          isMyTurn={isMyTurn}
          disabled={Boolean(winner) || aiThinking}
          onMove={handlePlayerMove}
          onRoll={handlePlayerRoll}
          hint={hint}
        />
        {winner && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/55 backdrop-blur-[2px] rounded-2xl p-4">
            <div className="w-full max-w-sm rounded-2xl bg-[#160904]/95 border border-amber-400/50 shadow-2xl p-5 text-center space-y-4">
              <div
                className={`w-14 h-14 mx-auto rounded-2xl flex items-center justify-center border ${
                  winner === myColor
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
                    : 'bg-rose-500/20 border-rose-400/45 text-rose-300'
                }`}
              >
                <Trophy className="w-7 h-7" />
              </div>
              <div className="space-y-1">
                <h3
                  className={`text-xl font-black ${
                    winner === myColor ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {winner === myColor ? 'مبروك الفوز!' : 'حظ أوفر في المرة القادمة'}
                </h3>
                <p className="text-xs text-slate-300">
                  {winner === myColor
                    ? 'أحسنت! تمكنت من الفوز على الذكاء الاصطناعي.'
                    : 'فاز الذكاء الاصطناعي بهذه الجولة — جرّب مرة أخرى.'}
                </p>
              </div>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={startNewGame}
                  className="crash-orange-btn text-white text-xs font-black px-5 py-2.5 rounded-xl inline-flex items-center gap-1.5"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>إعادة المباراة</span>
                </button>
                <button
                  type="button"
                  onClick={onExit}
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-bold"
                >
                  العودة للصالة
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
