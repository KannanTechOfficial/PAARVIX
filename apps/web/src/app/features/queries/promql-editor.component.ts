/*
 * Paarvix — See your data clearly.
 * Copyright (C) 2026 Kannan / KannanTech (kannantech.com)
 * Licensed under the GNU Affero General Public License v3.0. See LICENSE.
 * Commercial licenses: support@kannantech.com
 */

import {
  AfterViewInit, ChangeDetectionStrategy, Component, ElementRef, OnDestroy, computed, effect, inject, input, output, signal, viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '@ngx-translate/core';
import { type PromQueryOptions, TIME_PRESETS } from '@paarvix/shared';
import { firstValueFrom } from 'rxjs';
import { ThemeService } from '../../core/services/theme.service';
import { type MonacoApi, type MonacoEditor, loadMonaco } from './monaco-loader';
import { QueriesApiService } from './queries-api.service';

/** PromQL words the editor colours and suggests. Written from the language's public reference. */
const FUNCTIONS = [
  'abs', 'absent', 'absent_over_time', 'avg_over_time', 'ceil', 'changes', 'clamp', 'clamp_max', 'clamp_min', 'count_over_time', 'day_of_month',
  'day_of_week', 'delta', 'deriv', 'exp', 'floor', 'histogram_quantile', 'holt_winters', 'hour', 'idelta', 'increase', 'irate', 'label_join',
  'label_replace', 'last_over_time', 'ln', 'log2', 'log10', 'max_over_time', 'min_over_time', 'minute', 'month', 'predict_linear',
  'quantile_over_time', 'rate', 'resets', 'round', 'scalar', 'sort', 'sort_desc', 'sqrt', 'stddev_over_time', 'sum_over_time', 'time',
  'timestamp', 'vector', 'year',
];
const AGGREGATIONS = ['sum', 'avg', 'min', 'max', 'count', 'group', 'stddev', 'stdvar', 'topk', 'bottomk', 'quantile', 'count_values'];
const KEYWORDS = ['by', 'without', 'on', 'ignoring', 'group_left', 'group_right', 'offset', 'bool', 'and', 'or', 'unless'];

type Fn = 'none' | 'rate' | 'increase' | 'avg' | 'sum' | 'max' | 'min';
interface Matcher { label: string; op: '=' | '!=' | '=~' | '!~'; value: string }

let languageReady = false;

/** Colours PromQL in Monaco. Registered once per page. */
function registerPromql(m: MonacoApi) {
  if (languageReady || m.languages.getLanguages().some((l) => l.id === 'promql')) {
    languageReady = true;
    return;
  }
  languageReady = true;
  m.languages.register({ id: 'promql' });
  m.languages.setLanguageConfiguration('promql', {
    brackets: [['{', '}'], ['[', ']'], ['(', ')']],
    autoClosingPairs: [{ open: '{', close: '}' }, { open: '[', close: ']' }, { open: '(', close: ')' }, { open: '"', close: '"' }],
    comments: { lineComment: '#' },
  });
  m.languages.setMonarchTokensProvider('promql', {
    functions: FUNCTIONS,
    aggregations: AGGREGATIONS,
    keywords: KEYWORDS,
    tokenizer: {
      root: [
        [/#.*$/, 'comment'],
        [/"([^"\\]|\\.)*"/, 'string'],
        [/'([^'\\]|\\.)*'/, 'string'],
        [/\[[0-9]+[smhdwy]\]/, 'number'],
        [/\{\{[^}]*\}\}/, 'variable'],
        [/[a-zA-Z_:][\w:]*/, { cases: { '@functions': 'predefined', '@aggregations': 'keyword', '@keywords': 'keyword', '@default': 'identifier' } }],
        [/\d+(\.\d+)?([eE][-+]?\d+)?/, 'number'],
        [/[{}()[\]]/, '@brackets'],
        [/(=~|!~|!=|==|>=|<=|[=<>+\-*/%^])/, 'operator'],
      ],
    },
  });
}

/**
 * PromQL mode of the query editor: a metric picker that writes the expression for you, and a Monaco editor
 * with PromQL colours and suggestions of metric names, label names and label values from the source.
 */
@Component({
  selector: 'pvx-promql-editor',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, TranslatePipe],
  template: `
    <details class="picker" [open]="!expr()">
      <summary>{{ 'prom.picker' | translate }}</summary>
      <div class="grid">
        <label class="pvx-field"><span>{{ 'prom.metric' | translate }}</span>
          <input class="pvx-input mono" list="prom-metrics" [ngModel]="metric()" (ngModelChange)="pickMetric($event)" spellcheck="false" />
          <datalist id="prom-metrics">@for (m of metrics(); track m) { <option [value]="m"></option> }</datalist>
        </label>
        <label class="pvx-field"><span>{{ 'prom.function' | translate }}</span>
          <select class="pvx-select" [ngModel]="fn()" (ngModelChange)="fn.set($event)">
            @for (f of fns; track f) { <option [value]="f">{{ 'prom.fn.' + f | translate }}</option> }
          </select>
        </label>
        @if (fn() === 'avg' || fn() === 'sum' || fn() === 'max' || fn() === 'min') {
          <label class="pvx-field"><span>{{ 'prom.by' | translate }}</span>
            <select class="pvx-select" [ngModel]="by()" (ngModelChange)="by.set($event)">
              <option value="">{{ 'prom.byNothing' | translate }}</option>
              @for (l of labels(); track l) { <option [value]="l">{{ l }}</option> }
            </select>
          </label>
        }
      </div>
      <div class="matchers">
        @for (m of matchers(); track $index; let i = $index) {
          <div class="rule">
            <select class="pvx-select" [ngModel]="m.label" (ngModelChange)="setMatcher(i, { label: $event, value: '' })" [attr.aria-label]="'prom.label' | translate">
              @for (l of labels(); track l) { <option [value]="l">{{ l }}</option> }
            </select>
            <select class="pvx-select op" [ngModel]="m.op" (ngModelChange)="setMatcher(i, { op: $event })" [attr.aria-label]="'queries.condition' | translate">
              @for (o of ops; track o) { <option [value]="o">{{ o }}</option> }
            </select>
            <input class="pvx-input mono" [attr.list]="'prom-values-' + i" [ngModel]="m.value" (ngModelChange)="setMatcher(i, { value: $event })"
              (focus)="loadValues(m.label)" [attr.aria-label]="'queries.value' | translate" spellcheck="false" />
            <datalist [id]="'prom-values-' + i">@for (v of values()[m.label] ?? []; track v) { <option [value]="v"></option> }</datalist>
            <button type="button" class="pvx-btn small ghost" (click)="removeMatcher(i)" [attr.aria-label]="'queries.removeStep' | translate">×</button>
          </div>
        }
        <div class="rule">
          <button type="button" class="pvx-btn small" (click)="addMatcher()" [disabled]="!labels().length">{{ 'prom.addLabel' | translate }}</button>
          <button type="button" class="pvx-btn small primary" (click)="usePicked()" [disabled]="!metric()">{{ 'prom.use' | translate }}</button>
          <code class="preview">{{ picked() }}</code>
        </div>
      </div>
    </details>

    @if (failed()) {
      <p class="pvx-note error" role="alert">{{ 'queries.editorFailed' | translate }}</p>
      <textarea class="fallback" [value]="expr()" (input)="exprChange.emit($any($event.target).value)" [attr.aria-label]="'prom.expr' | translate" spellcheck="false"></textarea>
    } @else {
      @if (!ready()) { <p class="loading">{{ 'queries.editorLoading' | translate }}</p> }
      <div #host class="host" [class.hidden]="!ready()" role="textbox" aria-multiline="true" [attr.aria-label]="'prom.expr' | translate"></div>
    }

    <div class="opts">
      <div class="seg small" role="radiogroup" [attr.aria-label]="'prom.mode' | translate">
        <button type="button" role="radio" [class.on]="options().mode === 'range'" [attr.aria-checked]="options().mode === 'range'" (click)="setOption({ mode: 'range' })">{{ 'prom.range' | translate }}</button>
        <button type="button" role="radio" [class.on]="options().mode === 'instant'" [attr.aria-checked]="options().mode === 'instant'" (click)="setOption({ mode: 'instant' })">{{ 'prom.instant' | translate }}</button>
      </div>
      @if (options().mode === 'range') {
        <label class="inline"><span>{{ 'prom.legend' | translate }}</span>
          <input class="pvx-input mono" [ngModel]="options().legend ?? ''" (ngModelChange)="setOption({ legend: $event || undefined })" placeholder="{instance}" spellcheck="false" /></label>
      }
      <label class="inline"><span>{{ 'prom.runOver' | translate }}</span>
        <select class="pvx-select" [ngModel]="time()" (ngModelChange)="timeChange.emit($event)">
          @for (p of presets; track p) { <option [value]="p">{{ 'time.preset.' + p | translate }}</option> }
        </select></label>
    </div>
    <small class="hint">{{ 'prom.hint' | translate: hintParams }}</small>
  `,
  styles: [`
    :host { display: grid; gap: 12px; }
    .picker { border: 1px solid var(--pvx-border); border-radius: var(--pvx-radius); padding: 10px 12px; background: var(--pvx-bg-sunken); }
    .picker summary { cursor: pointer; font-weight: 600; font-size: 14px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 10px; margin-top: 10px; }
    .matchers { display: grid; gap: 8px; margin-top: 10px; }
    .rule { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
    .rule .op { width: 72px; }
    .preview { font: 12px var(--pvx-font-code); color: var(--pvx-text-muted); overflow-wrap: anywhere; }
    .host { height: 140px; border: 1px solid var(--pvx-border-strong); border-radius: var(--pvx-radius); overflow: hidden; }
    .host.hidden { visibility: hidden; height: 0; }
    .loading { color: var(--pvx-text-muted); font-size: 14px; }
    .fallback { width: 100%; height: 120px; padding: 10px; font: 14px/1.5 var(--pvx-font-code); background: var(--pvx-bg-card); color: var(--pvx-text); border: 1px solid var(--pvx-border-strong); border-radius: var(--pvx-radius); }
    .opts { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; }
    .inline { display: flex; gap: 8px; align-items: center; font-size: 13px; }
    .mono { font-family: var(--pvx-font-code); }
    .hint { color: var(--pvx-text-muted); font-size: 12.5px; line-height: 1.5; }
  `],
})
export class PromqlEditorComponent implements AfterViewInit, OnDestroy {
  readonly sourceId = input.required<string>();
  /** Metric names, from the source's schema. */
  readonly metrics = input<string[]>([]);
  readonly expr = input('');
  readonly options = input<PromQueryOptions>({ mode: 'range' });
  readonly time = input('1h');
  readonly exprChange = output<string>();
  readonly optionsChange = output<PromQueryOptions>();
  readonly timeChange = output<string>();
  readonly run = output<void>();

  private readonly api = inject(QueriesApiService);
  private readonly themeService = inject(ThemeService);
  readonly fns: Fn[] = ['none', 'rate', 'increase', 'avg', 'sum', 'max', 'min'];
  readonly ops: Matcher['op'][] = ['=', '!=', '=~', '!~'];
  readonly presets = TIME_PRESETS;
  readonly hintParams = { w: '{{range.window}}', f: '{{server}}' };

  readonly metric = signal('');
  readonly fn = signal<Fn>('none');
  readonly by = signal('');
  readonly matchers = signal<Matcher[]>([]);
  readonly labels = signal<string[]>([]);
  readonly values = signal<Record<string, string[]>>({});

  readonly ready = signal(false);
  readonly failed = signal(false);
  private readonly host = viewChild<ElementRef<HTMLElement>>('host');
  private monaco: MonacoApi | null = null;
  private editor: MonacoEditor | null = null;
  private completion: { dispose(): void } | null = null;
  private resize: ResizeObserver | null = null;
  private readonly labelCache = new Map<string, Promise<string[]>>();
  private readonly valueCache = new Map<string, Promise<string[]>>();

  /** The expression the picker would write. */
  readonly picked = computed(() => {
    const metric = this.metric().trim();
    if (!metric) return '';
    const sel = this.matchers().filter((m) => m.label && m.value !== '')
      .map((m) => `${m.label}${m.op}"${m.value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',');
    const series = sel ? `${metric}{${sel}}` : metric;
    const counter = /_(total|count|sum|bucket)$/.test(metric);
    const inner = counter && this.fn() !== 'rate' && this.fn() !== 'increase' && this.fn() !== 'none' ? `rate(${series}[{{range.window}}])` : series;
    switch (this.fn()) {
      case 'rate': return `rate(${series}[{{range.window}}])`;
      case 'increase': return `increase(${series}[{{range.window}}])`;
      case 'none': return series;
      default: return `${this.fn()}${this.by() ? ` by (${this.by()})` : ''} (${inner})`;
    }
  });

  constructor() {
    effect(() => this.monaco?.editor.setTheme(this.themeService.theme() === 'dark' ? 'vs-dark' : 'vs'));
    effect(() => {
      const v = this.expr();
      if (this.editor && this.editor.getValue() !== v) this.editor.setValue(v);
    });
  }

  async ngAfterViewInit() {
    try {
      this.monaco = await loadMonaco();
    } catch {
      this.failed.set(true);
      return;
    }
    registerPromql(this.monaco);
    const el = this.host()?.nativeElement;
    if (!el) return;
    this.editor = this.monaco.editor.create(el, {
      value: this.expr(),
      language: 'promql',
      theme: this.themeService.theme() === 'dark' ? 'vs-dark' : 'vs',
      minimap: { enabled: false },
      fontFamily: 'JetBrains Mono, monospace',
      fontSize: 14,
      lineNumbers: 'off',
      scrollBeyondLastLine: false,
      wordWrap: 'on',
      ariaLabel: 'PromQL',
    });
    this.editor.onDidChangeModelContent(() => this.exprChange.emit(this.editor!.getValue()));
    this.editor.addCommand(this.monaco.KeyMod.CtrlCmd | this.monaco.KeyCode.Enter, () => this.run.emit());
    this.resize = new ResizeObserver(() => this.editor?.layout());
    this.resize.observe(el);
    this.registerCompletion();
    this.ready.set(true);
  }

  private lookupLabels(metric: string): Promise<string[]> {
    let p = this.labelCache.get(metric);
    if (!p) {
      p = firstValueFrom(this.api.promLookup(this.sourceId(), { kind: 'labels', metric })).catch(() => []);
      this.labelCache.set(metric, p);
    }
    return p;
  }

  private lookupValues(label: string, metric?: string): Promise<string[]> {
    const key = `${metric ?? ''}|${label}`;
    let p = this.valueCache.get(key);
    if (!p) {
      p = firstValueFrom(this.api.promLookup(this.sourceId(), { kind: 'values', label, metric })).catch(() => []);
      this.valueCache.set(key, p);
    }
    return p;
  }

  /** Inside {…}: label names of the metric before it. After label=": its values. Elsewhere: metrics and functions. */
  private registerCompletion() {
    if (!this.monaco) return;
    const kinds = this.monaco.languages.CompletionItemKind;
    this.completion?.dispose();
    this.completion = this.monaco.languages.registerCompletionItemProvider('promql', {
      triggerCharacters: ['{', ',', '"', '('],
      provideCompletionItems: async (
        model: { getWordUntilPosition(p: unknown): { startColumn: number; endColumn: number }; getValueInRange(r: unknown): string },
        position: { lineNumber: number; column: number },
      ) => {
        const word = model.getWordUntilPosition(position);
        const range = { startLineNumber: position.lineNumber, endLineNumber: position.lineNumber, startColumn: word.startColumn, endColumn: word.endColumn };
        const before = model.getValueInRange({ startLineNumber: 1, startColumn: 1, endLineNumber: position.lineNumber, endColumn: position.column });
        const valueCtx = /([a-zA-Z_:][\w:]*)?\{[^}]*?([a-zA-Z_]\w*)\s*(=~|!~|!=|=)\s*"[^"]*$/.exec(before);
        if (valueCtx) {
          const vals = await this.lookupValues(valueCtx[2], valueCtx[1]);
          return { suggestions: vals.slice(0, 500).map((v) => ({ label: v, kind: kinds['Value'], insertText: v, range })) };
        }
        const labelCtx = /([a-zA-Z_:][\w:]*)?\{[^}"]*(?:"[^"]*"[^}"]*)*$/.exec(before);
        if (labelCtx) {
          const labels = labelCtx[1] ? await this.lookupLabels(labelCtx[1]) : this.labels();
          return { suggestions: labels.map((l) => ({ label: l, kind: kinds['Field'], insertText: l, range })) };
        }
        return {
          suggestions: [
            ...this.metrics().slice(0, 3000).map((m) => ({ label: m, kind: kinds['Variable'], insertText: m, range })),
            ...FUNCTIONS.map((f) => ({ label: f, kind: kinds['Function'], insertText: f, range })),
            ...AGGREGATIONS.map((f) => ({ label: f, kind: kinds['Function'], insertText: f, range })),
            ...KEYWORDS.map((k) => ({ label: k, kind: kinds['Keyword'], insertText: k, range })),
            { label: '{{range.window}}', kind: kinds['Snippet'], insertText: '{{range.window}}', detail: 'rate window for the step', range },
          ],
        };
      },
    });
  }

  async pickMetric(name: string) {
    this.metric.set(name);
    this.matchers.set([]);
    this.by.set('');
    if (!this.metrics().includes(name)) return;
    this.labels.set((await this.lookupLabels(name)).filter((l) => l !== '__name__'));
  }

  addMatcher() {
    const first = this.labels()[0];
    if (first) this.matchers.update((list) => [...list, { label: first, op: '=', value: '' }]);
  }

  setMatcher(i: number, patch: Partial<Matcher>) {
    this.matchers.update((list) => list.map((m, j) => (j === i ? { ...m, ...patch } : m)));
  }

  removeMatcher(i: number) {
    this.matchers.update((list) => list.filter((_, j) => j !== i));
  }

  async loadValues(label: string) {
    if (!label || this.values()[label]) return;
    const vals = await this.lookupValues(label, this.metric() || undefined);
    this.values.update((v) => ({ ...v, [label]: vals }));
  }

  usePicked() {
    const e = this.picked();
    if (!e) return;
    this.exprChange.emit(e);
    this.run.emit();
  }

  setOption(patch: Partial<PromQueryOptions>) {
    this.optionsChange.emit({ ...this.options(), ...patch });
  }

  ngOnDestroy() {
    this.resize?.disconnect();
    this.completion?.dispose();
    this.editor?.dispose();
  }
}
