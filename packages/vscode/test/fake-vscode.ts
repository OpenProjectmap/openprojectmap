// A small stand-in for the `vscode` module, enough to run the extension's own code in tests. The
// real editor is covered by the end-to-end run (packages/vscode/e2e).
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

type Listener<T> = (value: T) => void;

export class Disposable {
  constructor(private readonly fn: () => void = () => undefined) {}
  static from(...items: { dispose(): void }[]): Disposable {
    return new Disposable(() => items.forEach((i) => i.dispose()));
  }
  dispose(): void {
    this.fn();
  }
}

export class EventEmitter<T> {
  private listeners = new Set<Listener<T>>();
  event = (listener: Listener<T>): Disposable => {
    this.listeners.add(listener);
    return new Disposable(() => this.listeners.delete(listener));
  };
  fire(value: T): void {
    for (const l of [...this.listeners]) l(value);
  }
  dispose(): void {
    this.listeners.clear();
  }
}

export class Uri {
  readonly scheme = 'file';
  private constructor(readonly fsPath: string) {}
  get path(): string {
    return this.fsPath;
  }
  static file(path: string): Uri {
    return new Uri(path);
  }
  static joinPath(base: Uri, ...parts: string[]): Uri {
    return new Uri(join(base.fsPath, ...parts));
  }
}

export class RelativePattern {
  constructor(
    readonly base: Uri,
    readonly pattern: string,
  ) {}
}

export class Range {
  constructor(
    readonly startLine: number,
    readonly startCharacter: number,
    readonly endLine: number,
    readonly endCharacter: number,
  ) {}
}

export enum DiagnosticSeverity {
  Error,
  Warning,
  Information,
  Hint,
}

export class Diagnostic {
  source?: string;
  code?: string;
  constructor(
    readonly range: Range,
    readonly message: string,
    readonly severity: DiagnosticSeverity,
  ) {}
}

export interface FakeWatcher {
  pattern: string | RelativePattern;
  change: EventEmitter<Uri>;
  create: EventEmitter<Uri>;
  delete: EventEmitter<Uri>;
  disposed: boolean;
}

/** What a test controls and reads. */
export const state = {
  root: '',
  trusted: true,
  watchers: [] as FakeWatcher[],
  problems: new Map<string, Diagnostic[]>(),
  context: new Map<string, unknown>(),
  warnings: [] as string[],
  panels: [] as FakePanel[],
  commands: new Map<string, (...args: unknown[]) => unknown>(),
  saved: new EventEmitter<{ uri: Uri }>(),
};

export function reset(root: string): void {
  state.root = root;
  state.trusted = true;
  state.watchers = [];
  state.problems = new Map();
  state.context = new Map();
  state.warnings = [];
  state.panels = [];
  state.commands = new Map();
  state.saved = new EventEmitter();
}

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? ['node_modules', '.git', 'dist'].includes(e.name)
        ? []
        : walk(join(dir, e.name))
      : [join(dir, e.name)],
  );

const never = (): Disposable => new Disposable();

export const workspace = {
  get isTrusted(): boolean {
    return state.trusted;
  },
  textDocuments: [] as { uri: Uri; isDirty: boolean }[],
  findFiles: async (): Promise<Uri[]> =>
    walk(state.root)
      .filter((f) => f.endsWith('opmap.config.json'))
      .map((f) => Uri.file(f)),
  createFileSystemWatcher(pattern: string | RelativePattern) {
    const w: FakeWatcher = {
      pattern,
      change: new EventEmitter(),
      create: new EventEmitter(),
      delete: new EventEmitter(),
      disposed: false,
    };
    state.watchers.push(w);
    return {
      onDidChange: w.change.event,
      onDidCreate: w.create.event,
      onDidDelete: w.delete.event,
      dispose: () => {
        w.disposed = true;
      },
    };
  },
  onDidChangeWorkspaceFolders: never,
  onDidSaveTextDocument: (l: Listener<{ uri: Uri }>) => state.saved.event(l),
  onDidGrantWorkspaceTrust: never,
  asRelativePath: (p: string): string => relative(state.root, p) || '.',
};

export enum ViewColumn {
  Active = -1,
}

export class FakePanel {
  title: string;
  disposed = false;
  revealed = 0;
  writes = 0;
  private current = '';
  private readonly closed = new EventEmitter<void>();
  readonly onDidDispose = this.closed.event;
  readonly webview: { html: string };
  constructor(
    readonly viewType: string,
    title: string,
    readonly options: Record<string, unknown>,
  ) {
    this.title = title;
    const setHtml = (v: string): void => {
      this.current = v;
      this.writes++;
    };
    const getHtml = (): string => this.current;
    this.webview = {
      get html() {
        return getHtml();
      },
      set html(v: string) {
        setHtml(v);
      },
    };
  }
  reveal(): void {
    this.revealed++;
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.closed.fire();
  }
}

export const window = {
  createWebviewPanel: (
    viewType: string,
    title: string,
    _column: ViewColumn,
    options: Record<string, unknown>,
  ): FakePanel => {
    const panel = new FakePanel(viewType, title, options);
    state.panels.push(panel);
    return panel;
  },
  activeTextEditor: undefined as { document: { uri: Uri } } | undefined,
  showWarningMessage: async (message: string): Promise<undefined> => {
    state.warnings.push(message);
    return undefined;
  },
  showQuickPick: async (): Promise<unknown> => undefined,
};

export const commands = {
  registerCommand: (id: string, run: (...args: unknown[]) => unknown): Disposable => {
    state.commands.set(id, run);
    return new Disposable(() => state.commands.delete(id));
  },
  executeCommand: async (command: string, key: string, value: unknown): Promise<void> => {
    if (command === 'setContext') state.context.set(key, value);
  },
};

export const languages = {
  createDiagnosticCollection: () => ({
    clear: () => state.problems.clear(),
    set: (uri: Uri, list: Diagnostic[]) => state.problems.set(uri.fsPath, list),
    dispose: () => state.problems.clear(),
  }),
};
