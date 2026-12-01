import type { KeyboardEvent, ReactNode } from 'react';
import { AlertTriangle, ArrowDown, Check, Lock, Plus, RotateCw, Trash2 } from 'lucide-react';
import { focusLater, announce } from '@/app/announce';
import { type Issue, isMinimum, pieceName, ratioHint, rowIssues, unitLabel } from '@/app/job';
import { DELAY, type GoalChoice, actions, goalChoice, useApp } from '@/app/store';
import { ColorPicker } from '@/components/color-picker';
import { IconButton } from '@/components/icon-button';
import { InfoTip, Terms } from '@/components/info-tip';
import { NumberField, readMeasure, readSize, readWhole } from '@/components/number-field';
import { Segmented } from '@/components/segmented';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { pieceCode, textColor } from '@/lib/drawing.js';
import * as M from '@/lib/model.js';
import type { Job } from '@/lib/model.js';
import { cn } from '@/lib/utils';

const GOAL_HINT: Record<GoalChoice, string> = {
  list: 'Cut exactly these quantities on as few boards as possible. To use as many boards as needed, leave How many blank.',
  ratio: 'Fill your boards with as many complete sets as fit, then extras that keep the same mix.',
  minimum: 'Fill your boards. Cut at least these quantities, then as many extra pieces as fit.',
};

export function CodeChip({ color, code, className }: { color: string; code: string; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-grid h-[18px] min-w-[18px] flex-none place-items-center rounded-[4px] px-[3px] text-[11px] leading-none font-bold shadow-[inset_0_0_0_1px_rgb(0_0_0/0.22)]', className)}
      style={{ background: color, color: textColor(color) }}
    >
      {code}
    </span>
  );
}

function ColumnHead({ cells }: { cells: [string, string, string?][] }) {
  return (
    <div className="row-head text-xs font-semibold whitespace-nowrap text-muted-foreground" aria-hidden="true">
      {cells.map(([cls, text, unit]) => (
        <span key={cls} className={cls}>
          {text}
          {unit && <span className="font-normal"> {unit}</span>}
        </span>
      ))}
    </div>
  );
}

function RowError({ id, issue }: { id: string; issue: Issue | null }) {
  return <p className="row-error text-[13px] font-medium text-destructive" id={id}>{issue?.text ?? ''}</p>;
}

function AddButton({ id, children, onClick }: { id?: string; children: ReactNode; onClick: () => void }) {
  return (
    <Button id={id} variant="ghost" onClick={onClick} className="-ml-1.5 justify-self-start pr-2.5 pl-1.5 text-sm text-primary-strong hover:bg-accent hover:text-primary-strong">
      <Plus />
      {children}
    </Button>
  );
}

function useShownIssues(job: Job) {
  const revealed = useApp((s) => s.revealed);
  const issues = rowIssues(job);
  return (id: string) => (revealed.has(id) ? issues.get(id) ?? null : null);
}

function Boards({ job }: { job: Job }) {
  const issueOf = useShownIssues(job);
  const units = job.settings.units;
  const u = unitLabel(job);
  const list = job.goal.kind === 'list';
  return (
    <section className="grid min-w-0 gap-2" aria-labelledby="boards-title">
      <div className="flex items-center gap-1">
        <h2 id="boards-title" className="text-sm font-[650]">Boards</h2>
        <InfoTip label="Boards">
          <Terms
            items={[
              ['Board', 'The sheet you cut the pieces from: plywood, MDF, melamine, acrylic, sheet metal and so on.'],
              ['Size', 'Pick a common sheet size, or type your own width and height.'],
              ['How many', list ? 'How many of these boards you have. Leave it blank to use as many as needed.' : 'How many of these boards you have. The result fills them with as many pieces as fit.'],
              ['Board size', 'Add another size if you have offcuts or a second kind of sheet. Larger boards are used first.'],
            ]}
          />
        </InfoTip>
      </div>
      <div className="rows grid gap-1.5">
        <ColumnHead cells={[['c-size', 'Size'], ['c-w', 'Width', u], ['c-h', 'Height', u], ['c-q', 'How many']]} />
        {job.boards.map((b, i) => {
          const id = `board-${b.id}`;
          const issue = issueOf(b.id);
          const err = (f: string) => (issue?.field === f ? { id: `${id}-error` } : null);
          const preset = M.presetIndex(b, units);
          return (
            <div key={b.id} className="row board-row">
              <div className="c-size min-w-0">
                <Select value={preset >= 0 ? String(preset) : ''} onValueChange={(v) => actions.pickPreset(b.id, Number(v))}>
                  <SelectTrigger id={`${id}-size`} aria-label={`Common sizes for board ${i + 1}`} className="w-full">
                    <SelectValue placeholder="Custom size" />
                  </SelectTrigger>
                  <SelectContent position="popper">
                    {M.PRESETS.map((p, n) => (
                      <SelectItem key={p.label} value={String(n)}>{p.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <NumberField id={`${id}-w`} className="c-w" label="Width" unit={u} value={b.width} read={readSize} error={err('w')} onValue={(v) => actions.updateBoard(b.id, { width: v })} />
              <NumberField id={`${id}-h`} className="c-h" label="Height" unit={u} value={b.height} read={readSize} error={err('h')} onValue={(v) => actions.updateBoard(b.id, { height: v })} />
              <NumberField
                id={`${id}-q`}
                className="c-q"
                label="How many"
                integer
                value={b.quantity}
                read={readWhole}
                error={err('q')}
                placeholder={list ? 'Any' : undefined}
                title={list ? 'Leave empty to use as many boards as needed' : undefined}
                onValue={(v) => actions.updateBoard(b.id, { quantity: v })}
              />
              {job.boards.length > 1 && (
                <IconButton
                  tooltip="Remove this board size"
                  aria-label={`Remove board ${i + 1}`}
                  className="c-del"
                  onClick={() => {
                    focusLater(`board-${actions.removeBoard(b.id)}-w`);
                    announce('Board size removed');
                  }}
                >
                  <Trash2 />
                </IconButton>
              )}
              <RowError id={`${id}-error`} issue={issue} />
            </div>
          );
        })}
      </div>
      <AddButton onClick={() => focusLater(`board-${actions.addBoard()}-size`)}>Board size</AddButton>
    </section>
  );
}

function Pieces({ job }: { job: Job }) {
  const issueOf = useShownIssues(job);
  const u = unitLabel(job);
  const qtyLabel = M.quantityLabel(job.goal);
  return (
    <section className="grid min-w-0 gap-2" aria-labelledby="pieces-title">
      <div className="flex items-center gap-1">
        <h2 id="pieces-title" className="text-sm font-[650]">Pieces</h2>
        <InfoTip label="Pieces">
          <Terms
            items={[
              ['Piece', 'A part you want to cut. Its letter and colour mark it on the diagram.'],
              ['Width and height', 'The finished size of the piece. The blade width is added for you.'],
              [qtyLabel, QTY_HELP[goalChoice(job)]],
              ['Rotate', 'When on, a piece may be turned 90° to fit more on the board. Turn it off when wood grain or a pattern must run one way.'],
            ]}
          />
        </InfoTip>
      </div>
      <div className="rows grid gap-1.5">
        <ColumnHead cells={[['c-name', 'Piece'], ['c-w', 'Width', u], ['c-h', 'Height', u], ['c-q q-head', qtyLabel], ['c-rot', 'Rotate']]} />
        {job.parts.map((p, i) => {
          const id = `part-${p.id}`;
          const name = pieceName(job, p);
          const issue = issueOf(p.id);
          const err = (f: string) => (issue?.field === f ? { id: `${id}-error` } : null);
          return (
            <div key={p.id} className="row piece-row lit-row" data-part={p.id}>
              <ColorPicker
                id={`${id}-color`}
                className="c-sw"
                color={p.color}
                code={pieceCode(i)}
                name={name}
                onPick={(color) => actions.updatePart(p.id, { color }, DELAY.choice)}
              />
              <div className="c-name min-w-0">
                <label className="sr-only" htmlFor={`${id}-name`}>Name of piece {i + 1}</label>
                <Input
                  id={`${id}-name`}
                  className="name"
                  value={p.label}
                  placeholder={`Piece ${i + 1}`}
                  maxLength={M.LIMITS.label}
                  autoComplete="off"
                  onChange={(e) => actions.updatePart(p.id, { label: e.target.value })}
                />
              </div>
              <NumberField id={`${id}-w`} className="c-w" label="Width" unit={u} value={p.width} read={readSize} error={err('w')} onValue={(v) => actions.updatePart(p.id, { width: v })} />
              <NumberField id={`${id}-h`} className="c-h" label="Height" unit={u} value={p.height} read={readSize} error={err('h')} onValue={(v) => actions.updatePart(p.id, { height: v })} />
              <NumberField id={`${id}-q`} className="c-q" label={qtyLabel} integer value={p.quantity} read={readWhole} error={err('q')} onValue={(v) => actions.updatePart(p.id, { quantity: v })} />
              <Tooltip>
                <TooltipTrigger asChild>
                  <Toggle
                    id={`${id}-rot`}
                    className="c-rot h-[34px] text-muted-foreground aria-[pressed=false]:border aria-[pressed=false]:border-input aria-[pressed=false]:hover:bg-muted"
                    pressed={p.rotate}
                    onPressedChange={() => actions.toggleRotate(p.id)}
                    aria-label={`Allow rotating ${name}`}
                    aria-invalid={issue?.field === 'rot' ? true : undefined}
                    aria-errormessage={issue?.field === 'rot' ? `${id}-error` : undefined}
                  >
                    {p.rotate ? <RotateCw /> : <Lock />}
                  </Toggle>
                </TooltipTrigger>
                <TooltipContent>{p.rotate ? 'Can rotate. Turn off to keep a grain or pattern running one way.' : 'Fixed: the width runs along the board width, for grain or a pattern.'}</TooltipContent>
              </Tooltip>
              <IconButton
                tooltip="Delete"
                aria-label={`Delete ${name}`}
                className="c-del"
                onClick={() => {
                  const next = actions.removePiece(p.id);
                  focusLater(next ? `part-${next}-name` : 'add-piece');
                  announce('Piece deleted');
                }}
              >
                <Trash2 />
              </IconButton>
              <RowError id={`${id}-error`} issue={issue} />
            </div>
          );
        })}
        {!job.parts.length && <p className="text-[13px] text-muted-foreground">No pieces yet.</p>}
      </div>
      <AddButton id="add-piece" onClick={() => focusLater(`part-${actions.addPiece()}-name`)}>Add piece</AddButton>
      {isMinimum(job) && job.parts.length > 0 && <Fillers job={job} />}
    </section>
  );
}

function Fillers({ job }: { job: Job }) {
  const chosen = new Set(job.goal.kind === 'maximize' && job.goal.rule === 'minimum' ? job.goal.fillers : []);
  return (
    <div className="flex flex-wrap items-center gap-1.5 pt-0.5" role="group" aria-labelledby="fillers-title">
      <span id="fillers-title" className="mr-1 text-[13px] text-muted-foreground">Fill extra space with</span>
      {job.parts.map((p, i) => (
        <label
          key={p.id}
          htmlFor={`filler-${p.id}`}
          className="inline-flex min-h-[30px] max-w-full cursor-pointer items-center gap-1.5 rounded-full border border-input py-0.5 pr-2.5 pl-2 text-[13px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-background has-[[data-state=checked]]:border-primary has-[[data-state=checked]]:bg-accent touch:min-h-11"
        >
          <Checkbox
            id={`filler-${p.id}`}
            checked={chosen.has(p.id)}
            onCheckedChange={(c) => actions.setFiller(p.id, c === true)}
            className="size-[15px] border-muted-foreground focus-visible:ring-0 focus-visible:ring-offset-0 [&_svg]:size-3"
          />
          <CodeChip color={p.color} code={pieceCode(i)} />
          <span className="truncate">{pieceName(job, p)}</span>
        </label>
      ))}
    </div>
  );
}

const QTY_HELP: Record<GoalChoice, string> = {
  list: 'How many of this piece you need.',
  ratio: 'How many of this piece go in one set. A set is one of each quantity in this column, for example 2 shelves + 1 side. As many complete sets as fit are cut, then extra pieces in the same proportions.',
  minimum: 'The least you need of this piece. Once these all fit, extra pieces fill the leftover space.',
};

function Cutting({ job }: { job: Job }) {
  const u = unitLabel(job);
  return (
    <section className="flex flex-wrap items-center gap-x-5 gap-y-2.5 border-t pt-4" aria-label="Cutting">
      <div className="flex min-w-0 items-center gap-2">
        <Label htmlFor="kerf" className="text-[13px] font-semibold whitespace-nowrap text-subtle-foreground">Blade kerf</Label>
        <InfoTip label="Blade kerf">The width of material each cut turns into dust. Most saw blades remove about 3 mm (1/8 in). Each piece gets this much room so the finished sizes stay exact.</InfoTip>
        <NumberField id="kerf" layout="inline" className="w-[78px]" label="Blade kerf" unit={u} value={job.settings.kerf} read={readMeasure} describedBy="kerf-hint" onValue={(v) => actions.setSetting('kerf', v ?? 0, DELAY.typing)} />
        <span className="sr-only" id="kerf-hint">The width of material each cut removes. A saw blade takes about 3 mm.</span>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Label htmlFor="edge-trim" className="text-[13px] font-semibold whitespace-nowrap text-subtle-foreground">Edge trim</Label>
        <InfoTip label="Edge trim">How much to cut off every edge of the board first, for chipped or uneven factory edges. Use 0 if the edges are clean.</InfoTip>
        <NumberField id="edge-trim" layout="inline" className="w-[78px]" label="Edge trim" unit={u} value={job.settings.edgeTrim} read={readMeasure} describedBy="trim-hint" onValue={(v) => actions.setSetting('edgeTrim', v ?? 0, DELAY.typing)} />
        <span className="sr-only" id="trim-hint">Cut off each edge first, for chipped factory edges.</span>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <span id="cut-style-title" className="text-[13px] font-semibold whitespace-nowrap text-subtle-foreground">Cut style</span>
        <InfoTip label="Cut style">
          <Terms
            items={[
              ['Saw', 'Every cut runs straight across from edge to edge, as on a table, track or panel saw. You also get the order to make the cuts in.'],
              ['CNC', 'Pieces can sit anywhere, for a CNC router, laser or waterjet. Often fits more, but a saw cannot cut it.'],
            ]}
          />
        </InfoTip>
        <Segmented
          aria-labelledby="cut-style-title"
          value={job.settings.cutStyle}
          onValueChange={(v) => actions.setSetting('cutStyle', v, DELAY.choice)}
          options={[
            { value: 'guillotine', label: 'Saw', tooltip: 'Straight cuts from edge to edge, as on a table or panel saw. Lists the cut order.' },
            { value: 'free', label: 'CNC', tooltip: 'Any layout, for a CNC router, laser or waterjet.' },
          ]}
        />
      </div>
    </section>
  );
}

const TONE_TEXT = { ok: 'text-ok', warn: 'text-warn', bad: 'text-destructive', idle: 'text-muted-foreground', busy: '' } as const;

/** The phone's sticky bar: the verdict at a glance and a jump to the result. */
function Peek() {
  const status = useApp((s) => s.status);
  const shown = useApp((s) => s.shown);
  let tone: keyof typeof TONE_TEXT = 'idle';
  let text = '';
  if (status.kind === 'pending') [tone, text] = ['busy', 'Calculating…'];
  else if (status.kind === 'blocked') [tone, text] = ['warn', status.text];
  else if (status.kind === 'stopped') [tone, text] = ['warn', 'Stopped'];
  else if (status.kind === 'failed') [tone, text] = ['bad', 'Something went wrong'];
  else if (shown) [tone, text] = [({ ok: 'ok', partial: 'warn', infeasible: 'bad' } as const)[shown.result.status], shown.result.message];
  return (
    <a
      href="#results"
      id="peek"
      className="peek sticky bottom-0 z-[5] -mx-4 -mb-4 flex min-h-[52px] items-center gap-2.5 border-t bg-card px-4 py-2 font-semibold text-foreground no-underline shadow-[var(--bar-shadow)]"
      onClick={(e) => {
        e.preventDefault();
        const results = document.getElementById('results');
        results?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
        results?.focus({ preventScroll: true });
      }}
    >
      {tone === 'busy' ? <span className="spinner" aria-hidden="true" /> : tone === 'ok' ? <Check className={cn('size-[18px]', TONE_TEXT[tone])} aria-hidden="true" /> : <AlertTriangle className={cn('size-[18px]', TONE_TEXT[tone])} aria-hidden="true" />}
      <span className="peek-text min-w-0 flex-1 leading-[1.3]">{text}</span>
      <span className="inline-flex items-center gap-1 text-primary-strong">Result<ArrowDown className="size-4" aria-hidden="true" /></span>
    </a>
  );
}

function runOnEnter(e: KeyboardEvent<HTMLDivElement>) {
  if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
    e.preventDefault();
    actions.runNow();
  }
}

export function JobPanel() {
  const job = useApp((s) => s.job);
  const goal = goalChoice(job);
  return (
    <div id="inputs" role="form" aria-label="Job" className="panel grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-[22px] bg-card p-4" onKeyDown={runOnEnter}>
      <section className="grid min-w-0 gap-2" aria-label="Goal">
        <Segmented
          aria-label="Goal"
          className="flex w-full"
          value={goal}
          onValueChange={actions.setGoal}
          options={[
            { value: 'list', label: 'Cut my list' },
            { value: 'ratio', label: 'Fill by ratio' },
            { value: 'minimum', label: 'Fill at least' },
          ]}
        />
        <p className="min-h-[2.9em] text-[13px] leading-[1.45] text-muted-foreground" id="goal-hint">
          {GOAL_HINT[goal]}
          {goal === 'ratio' && ratioHint(job)}
        </p>
      </section>
      <Boards job={job} />
      <Pieces job={job} />
      <Cutting job={job} />
      <Peek />
    </div>
  );
}

