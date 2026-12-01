import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronLeft, ChevronRight, Copy, Download, FileText, Image, Link, Table2 } from 'lucide-react';
import { announce, focusLater } from '@/app/announce';
import { copyCutList, copyImage, copyShareLink, copyTable, exportResult, prepareImage } from '@/app/clipboard';
import { type Shown, actions, isStale, store, useApp } from '@/app/store';
import { CodeChip } from '@/components/job-panel';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Progress } from '@/components/ui/progress';
import { Table, TableBody, TableCaption, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useMediaQuery } from '@/hooks/use-media-query';
import { type Drawing, type SheetGroup, WANTED_LABEL, describeCut, goalKey, sheetDrawing } from '@/lib/drawing.js';
import * as M from '@/lib/model.js';
import type { Units } from '@/lib/model.js';
import type { Cut } from '@/lib/solver.js';
import { cn } from '@/lib/utils';

const STATUS_LABEL = { ok: 'Fits', partial: 'Partly fits', infeasible: "Doesn't fit" } as const;
const TONE = { ok: 'ok', partial: 'warn', infeasible: 'bad' } as const;
const fmt = (v: number, units: Units) => M.formatNumber(v, units);

function RunStatus({ hasResult }: { hasResult: boolean }) {
  const status = useApp((s) => s.status);
  const stopped = status.kind === 'stopped';
  useEffect(() => {
    if (stopped) {
      announce('Calculation stopped');
      focusLater('status-action');
    }
  }, [stopped]);
  const action = (label: string) => (
    <Button id="status-action" variant="outline" size="sm" onClick={actions.runNow}>{label}</Button>
  );
  let tone = '';
  let body: React.ReactNode = null;
  switch (status.kind) {
    case 'pending':
      body = (
        <>
          <span className="spinner" aria-hidden="true" />
          <span>Calculating…</span>
          {status.slow && (
            <>
              <span className="text-muted-foreground">{status.progress.message}</span>
              <Button variant="outline" size="sm" onClick={actions.cancel}>Cancel</Button>
              <Progress aria-label="Progress" value={Math.round(status.progress.fraction * 100)} className="absolute inset-x-0 -bottom-1.5 h-[3px] desk:bottom-0.5" />
            </>
          )}
        </>
      );
      break;
    case 'blocked':
      tone = hasResult ? 'text-warn' : '';
      body = (
        <>
          {hasResult && <AlertTriangle className="size-4" aria-hidden="true" />}
          <span>{hasResult ? `Out of date. ${status.text}` : status.text}</span>
        </>
      );
      break;
    case 'stopped':
      tone = 'text-warn';
      body = (
        <>
          <span>{hasResult ? 'Stopped. This result is out of date.' : 'Stopped before a layout was found.'}</span>
          {action(hasResult ? 'Calculate again' : 'Calculate')}
        </>
      );
      break;
    case 'failed':
      tone = 'text-destructive';
      body = (
        <>
          <AlertTriangle className="size-4" aria-hidden="true" />
          <span>Something went wrong. {status.text}</span>
          {action('Try again')}
        </>
      );
      break;
    default:
      break;
  }
  return (
    <div id="run-status" role="status" data-status={status.kind} className={cn('flex min-w-0 flex-[1_1_220px] flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-muted-foreground', tone)}>
      {body}
    </div>
  );
}

function MenuLine({ icon, label, hint }: { icon: React.ReactNode; label: string; hint?: string }) {
  return (
    <>
      {icon}
      <span className="flex-1">{label}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
    </>
  );
}

function ResultActions({ shown, stale }: { shown: Shown; stale: boolean }) {
  const warm = () => {
    if (!stale) void prepareImage(shown).catch(() => {});
  };
  const chevron = <ChevronDown className="size-3.5 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Button variant="outline" size="sm" onClick={() => copyShareLink(store.getState().job)}>
        <Link aria-hidden="true" />Share link
      </Button>
      <DropdownMenu onOpenChange={(open) => open && warm()}>
        <DropdownMenuTrigger asChild disabled={stale}>
          <Button variant="outline" size="sm" className="group" onPointerEnter={warm}>
            <Copy aria-hidden="true" />Copy{chevron}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          <DropdownMenuItem disabled={stale} onSelect={() => copyImage(shown)}>
            <MenuLine icon={<Image />} label="Image" hint="PNG" />
          </DropdownMenuItem>
          <DropdownMenuItem disabled={stale} onSelect={() => copyTable(shown)}>
            <MenuLine icon={<Table2 />} label="Table" hint="Excel, Sheets" />
          </DropdownMenuItem>
          <DropdownMenuItem disabled={stale} onSelect={() => copyCutList(shown)}>
            <MenuLine icon={<FileText />} label="Cut list" hint="Text" />
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger asChild disabled={stale}>
          <Button variant="outline" size="sm" className="group">
            <Download aria-hidden="true" />Export{chevron}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onSelect={() => exportResult(shown, 'png')}><MenuLine icon={<Image />} label="Image" hint="PNG" /></DropdownMenuItem>
          <DropdownMenuItem onSelect={() => exportResult(shown, 'pdf')}><MenuLine icon={<FileText />} label="Cut sheet" hint="PDF" /></DropdownMenuItem>
          <DropdownMenuItem onSelect={() => exportResult(shown, 'csv')}><MenuLine icon={<Table2 />} label="Spreadsheet" hint="CSV" /></DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function SheetSvg({ d, n, units, activeCut }: { d: Drawing; n: number; units: Units; activeCut: number | null }) {
  const v = d.view;
  const hatch = `hatch-${n}`;
  const tile = d.big / 70;
  return (
    <svg
      className="sheet-svg"
      viewBox={`${v.x} ${v.y} ${v.w} ${v.h}`}
      preserveAspectRatio="xMidYMin meet"
      role="img"
      aria-label={`Board layout, ${fmt(d.W, units)} by ${fmt(d.H, units)}, ${d.pieces.length} pieces. Hatched areas are offcuts.`}
    >
      <defs>
        <pattern id={hatch} patternUnits="userSpaceOnUse" width={tile} height={tile} patternTransform="rotate(45)">
          <rect width={tile} height={tile} className="hatch-bg" />
          <line x1={0} y1={0} x2={0} y2={tile} className="hatch-line" strokeWidth={d.big / 260} />
        </pattern>
      </defs>
      <rect x={0} y={0} width={d.W} height={d.H} fill={`url(#${hatch})`} className="sheet-board" strokeWidth={d.stroke * 1.5} />
      {d.pieces.map((p, i) => {
        const l = p.label;
        return (
          <g key={i} className="piece-shape" data-part={p.part.id}>
            <title>{`${p.part.name}: ${fmt(p.part.width!, units)} × ${fmt(p.part.height!, units)}${p.rotated ? ', rotated' : ''}`}</title>
            <rect x={p.x} y={p.y} width={p.w} height={p.h} fill={p.part.color} className="piece-rect" strokeWidth={d.stroke} />
            {l && (
              <text fontSize={l.size.toFixed(1)} textAnchor="middle" fill={p.ink} className="piece-label" transform={l.turned ? `rotate(-90 ${l.cx} ${l.cy})` : undefined}>
                {l.lines.map((line, j) => (
                  <tspan key={j} x={l.cx} y={l.cy + line.dy} className={line.bold ? 'piece-name-label' : undefined}>{line.text}</tspan>
                ))}
              </text>
            )}
          </g>
        );
      })}
      {d.cuts.length > 0 && (
        <g className="cut-lines">
          {d.cuts.map((c) => (
            <line key={c.order} x1={c.x1} y1={c.y1} x2={c.x2} y2={c.y2} className={cn('cut-line', activeCut === c.order && 'is-active')} strokeWidth={d.stroke * 3} />
          ))}
        </g>
      )}
      <g className="dims" fontSize={d.dims.size}>
        {d.dims.lines.map(([x1, y1, x2, y2], i) => <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth={d.stroke} />)}
        {d.dims.texts.map((t, i) => (
          <text key={i} x={t.x} y={t.y} textAnchor="middle" transform={t.turned ? `rotate(-90 ${t.x} ${t.y})` : undefined}>{t.text}</text>
        ))}
      </g>
    </svg>
  );
}

function CutSequence({ cuts, units, turned, open, onOpenChange, activeCut }: {
  cuts: Cut[];
  units: Units;
  turned: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  activeCut: number | null;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="mt-1.5 text-[13px]">
      <CollapsibleTrigger className="group flex w-fit cursor-pointer items-center gap-1 rounded-sm py-1 font-semibold text-primary-strong outline-none focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11">
        <ChevronRight className="size-4 transition-transform group-data-[state=open]:rotate-90" aria-hidden="true" />
        Cut sequence ({cuts.length} cuts)
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ol className="cut-list mt-1 max-h-[260px] list-decimal overflow-auto pl-[2.4em]">
          {cuts.map((c) => (
            <li key={c.order} tabIndex={0} data-order={c.order} className={cn('rounded-sm px-1 py-px outline-none focus-visible:ring-2 focus-visible:ring-ring', activeCut === c.order && 'bg-accent text-accent-foreground')}>
              {describeCut(c, units, turned)}
            </li>
          ))}
        </ol>
      </CollapsibleContent>
    </Collapsible>
  );
}

function SheetFigure({ group, n, units, partial, upright, parts }: {
  group: SheetGroup;
  n: number;
  units: Units;
  partial: boolean;
  upright: boolean;
  parts: Shown['desc']['parts'];
}) {
  const [open, setOpen] = useState(false);
  const [activeCut, setActiveCut] = useState<number | null>(null);
  const d = sheetDrawing(group.sheet, parts, units, { upright });
  const track = (target: EventTarget) => {
    const li = (target as Element).closest?.('.cut-list li') as HTMLElement | null;
    setActiveCut(li ? Number(li.dataset.order) : null);
  };
  return (
    <figure className={cn('sheet m-0 [&+&]:mt-7', open && 'show-cuts')} onPointerOver={(e) => track(e.target)} onFocus={(e) => track(e.target)}>
      <figcaption className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 text-[13px]">
        <span className="text-sm font-[650]">{group.title}</span>
        <span className="text-muted-foreground">{group.meta}</span>
        {group.count > 1 && <span className="rounded-full bg-accent px-2 py-px text-xs font-semibold text-accent-foreground">Same layout × {group.count}</span>}
        {partial && <span className="rounded-full bg-warn-bg px-2 py-px text-xs font-semibold text-warn">Incomplete: not every piece fits</span>}
      </figcaption>
      <div className="sheet-canvas mt-1.5 w-full" style={{ aspectRatio: (d.view.w / d.view.h).toFixed(4) }}>
        <SheetSvg d={d} n={n} units={units} activeCut={activeCut} />
      </div>
      <ul className="mt-2 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 text-[13px]" aria-label="Pieces on this board">
        {group.legend.map(({ part, count }) => (
          <li key={part.id} className="lit-row inline-flex items-center gap-1.5 rounded-md px-1 -mx-1" data-part={part.id}>
            <CodeChip color={part.color} code={part.code} />
            <span>{part.name} {fmt(part.width!, units)} × {fmt(part.height!, units)}</span>
            <span className="text-muted-foreground tabular-nums">× {count}</span>
          </li>
        ))}
        <li className="inline-flex items-center gap-1.5">
          <span className="offcut-swatch" aria-hidden="true" />
          <span>Offcut</span>
        </li>
      </ul>
      {d.turned && <p className="mt-1.5 text-[13px] text-muted-foreground">Shown upright to fit your screen. Pieces keep their real sizes.</p>}
      {group.sheet.cuts?.length ? <CutSequence cuts={group.sheet.cuts} units={units} turned={d.turned} open={open} onOpenChange={setOpen} activeCut={activeCut} /> : null}
    </figure>
  );
}

function PartTable({ shown }: { shown: Shown }) {
  const { desc, problem } = shown;
  const units = desc.units;
  return (
    <div className="table-wrap mt-[18px]">
      <Table className="text-[13px]">
        <TableCaption className="sr-only">Pieces placed</TableCaption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            <TableHead className="h-auto py-1.5 pl-0 text-xs font-semibold text-muted-foreground">Piece</TableHead>
            <TableHead className="h-auto py-1.5 text-right text-xs font-semibold text-muted-foreground max-[479px]:hidden">Size ({M.UNITS[units].label})</TableHead>
            <TableHead className="h-auto py-1.5 text-right text-xs font-semibold text-muted-foreground">{WANTED_LABEL[goalKey(problem.goal)]}</TableHead>
            <TableHead className="h-auto py-1.5 text-right text-xs font-semibold text-muted-foreground">Placed</TableHead>
            <TableHead className="h-auto py-1.5 text-xs font-semibold text-muted-foreground">Difference</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {desc.rows.map((r) => (
            <TableRow key={r.part.id} className="lit-row hover:bg-transparent" data-part={r.part.id}>
              <TableHead scope="row" className="h-auto py-1.5 pl-0 font-medium text-foreground">
                <span className="inline-flex items-center gap-2"><CodeChip color={r.part.color} code={r.part.code} />{r.part.name}</span>
              </TableHead>
              <TableCell className="py-1.5 text-right tabular-nums max-[479px]:hidden">{fmt(r.part.width!, units)} × {fmt(r.part.height!, units)}</TableCell>
              <TableCell className="py-1.5 text-right tabular-nums">{r.wanted}</TableCell>
              <TableCell className="py-1.5 text-right font-bold tabular-nums">{r.placed}</TableCell>
              <TableCell className={cn('py-1.5', r.short ? 'font-semibold text-destructive' : 'text-muted-foreground')}>{r.note}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function BoardPager({ groups, page, onPage }: { groups: SheetGroup[]; page: number; onPage: (n: number) => void }) {
  const last = groups.length - 1;
  const go = (n: number) => onPage(Math.max(0, Math.min(last, n)));
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowLeft') go(page - 1);
    else if (e.key === 'ArrowRight') go(page + 1);
    else return;
    e.preventDefault();
  };
  const label = (g: SheetGroup) => (g.count > 1 ? `${g.index + 1}–${g.index + g.count}` : String(g.index + 1));
  return (
    <nav className="pager flex flex-wrap items-center gap-1.5" aria-label="Boards" onKeyDown={onKeyDown}>
      <Button variant="outline" size="icon-sm" aria-label="Previous board" disabled={page === 0} onClick={() => go(page - 1)}>
        <ChevronLeft aria-hidden="true" />
      </Button>
      <div className="flex flex-wrap gap-1">
        {groups.map((g, n) => (
          <Button
            key={g.index}
            variant={n === page ? 'default' : 'ghost'}
            size="sm"
            className="min-w-8 tabular-nums touch:h-11 touch:min-w-11"
            aria-current={n === page ? 'page' : undefined}
            aria-label={g.count > 1 ? `Boards ${label(g)}, same layout` : `Board ${label(g)}`}
            onClick={() => go(n)}
          >
            {label(g)}
          </Button>
        ))}
      </div>
      <Button variant="outline" size="icon-sm" aria-label="Next board" disabled={page === last} onClick={() => go(page + 1)}>
        <ChevronRight aria-hidden="true" />
      </Button>
      <span className="ml-1 text-[13px] text-muted-foreground tabular-nums" aria-live="polite">
        {groups[page].count > 1 ? `Boards ${label(groups[page])}` : `Board ${label(groups[page])}`} of {groups[groups.length - 1].index + groups[groups.length - 1].count}
      </span>
    </nav>
  );
}

function ResultView({ shown, stale }: { shown: Shown; stale: boolean }) {
  const { result, desc } = shown;
  const upright = useMediaQuery('(max-width: 640px)');
  const tone = TONE[result.status];
  const [page, setPage] = useState(0);
  const pages = desc.groups.length;
  const current = Math.min(page, pages - 1);
  const group = desc.groups[current];
  return (
    <div className={cn('result', stale && 'is-stale')}>
      <div className={cn('verdict grid grid-cols-[22px_minmax(0,1fr)] items-start gap-x-2 text-base leading-[1.35] font-[650]')} data-tone={tone}>
        {result.status === 'ok' ? <Check className="mt-px size-5 text-ok" aria-hidden="true" /> : <AlertTriangle className={cn('mt-px size-5', tone === 'warn' ? 'text-warn' : 'text-destructive')} aria-hidden="true" />}
        <p className={cn(tone === 'warn' && 'text-warn', tone === 'bad' && 'text-destructive')}>
          <span className="sr-only">{STATUS_LABEL[result.status]}: </span>
          {result.message}
        </p>
        {result.stoppedEarly && <p className="col-start-2 text-[13px] font-normal text-muted-foreground">The search hit its time limit, so a better layout may exist.</p>}
      </div>
      <dl className="stats mt-1 mb-0 flex flex-wrap gap-x-4 gap-y-0.5 pl-[30px] text-[13px] text-muted-foreground">
        {desc.stats.map(([label, value]) => (
          <div key={label} className="stat flex gap-1">
            <dt>{label}</dt>
            <dd className="m-0 font-semibold text-foreground tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="sheets single mt-4">
        {pages > 1 && <BoardPager groups={desc.groups} page={current} onPage={setPage} />}
        <SheetFigure key={`${group.index}-${upright}`} group={group} n={current} units={desc.units} partial={result.status !== 'ok'} upright={upright} parts={desc.parts} />
      </div>
      <PartTable shown={shown} />
    </div>
  );
}

function Empty() {
  return (
    <div className="empty grid justify-items-center gap-1.5 px-3 py-12 text-center text-muted-foreground">
      <svg className="mb-1.5 w-[140px] fill-none stroke-input [stroke-dasharray:4_3] stroke-[1.5]" viewBox="0 0 120 64" aria-hidden="true">
        <rect x={2} y={2} width={116} height={60} rx={3} />
        <path d="M46 2v60M2 30h44M46 40h72M84 2v38" />
      </svg>
      <p className="font-[650] text-foreground">Your layout appears here</p>
      <p>It updates by itself once the boards and pieces are filled in.</p>
    </div>
  );
}

export function ResultPane() {
  const shown = useApp((s) => s.shown);
  const stale = useApp(isStale);
  const message = shown?.result.message;
  const lastMessage = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (shown && message !== lastMessage.current) announce(`${STATUS_LABEL[shown.result.status]}. ${message}`);
    lastMessage.current = message;
  }, [shown, message]);
  return (
    <section id="results" className="result-pane min-w-0 p-4 outline-none" aria-labelledby="results-title" tabIndex={-1}>
      <h2 id="results-title" className="sr-only">Result</h2>
      <div className="toolbar relative mb-2.5 flex min-h-[34px] flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <RunStatus hasResult={Boolean(shown)} />
        {shown && <ResultActions shown={shown} stale={stale} />}
      </div>
      <div className="results-body">{shown ? <ResultView shown={shown} stale={stale} /> : <Empty />}</div>
      <p className="about mt-6 text-xs text-muted-foreground">Runs in your browser. Nothing you enter leaves this page.</p>
    </section>
  );
}
