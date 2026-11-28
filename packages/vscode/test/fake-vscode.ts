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
  private constructor(
    readonly fsPath: string,
    readonly scheme = 'file',
  ) {}
  get path(): string {
    return this.fsPath;
  }
  static from(parts: { scheme: string; path: string }): Uri {
    return new Uri(parts.path, parts.scheme);
  }
  toString(): string {
    return `${this.scheme}:${this.fsPath}`;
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
  mcp: new Map<string, McpProvider>(),
  settings: new Map<string, unknown>(),
  configured: new EventEmitter<{ affectsConfiguration(s: string): boolean }>(),
  info: [] as string[],
  errors: [] as string[],
  answers: [] as Answer[],
  tabs: [] as { input: unknown }[],
  diffs: [] as { title: string; before: string; after: string }[],
  provider: undefined as Provider | undefined,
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
  state.mcp = new Map();
  state.settings = new Map();
  state.configured = new EventEmitter();
  state.info = [];
  state.errors = [];
  state.answers = [];
  state.tabs = [];
  state.diffs = [];
  workspace.textDocuments.length = 0;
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

export class TabInputTextDiff {
  constructor(
    readonly original: Uri,
    readonly modified: Uri,
  ) {}
}

type Provider = { provideTextDocumentContent(uri: Uri): string };

const never = (): Disposable => new Disposable();

export const workspace = {
  get isTrusted(): boolean {
    return state.trusted;
  },
  textDocuments: [] as { uri: Uri; isDirty: boolean }[],
  registerTextDocumentContentProvider: (_scheme: string, provider: Provider): Disposable => {
    state.provider = provider;
    return new Disposable();
  },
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
  getConfiguration: (section: string) => ({
    get: <T>(key: string, fallback: T): T =>
      (state.settings.get(`${section}.${key}`) as T | undefined) ?? fallback,
  }),
  onDidChangeConfiguration: (l: Listener<{ affectsConfiguration(s: string): boolean }>) =>
    state.configured.event(l),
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
  tabGroups: {
    get all() {
      return [{ tabs: state.tabs }];
    },
    close: async (tab: { input: unknown }): Promise<void> => {
      state.tabs.splice(state.tabs.indexOf(tab as never), 1);
    },
  },
  showInformationMessage: async (message: string): Promise<undefined> => {
    state.info.push(message);
    return undefined;
  },
  showErrorMessage: async (message: string): Promise<undefined> => {
    state.errors.push(message);
    return undefined;
  },
  showInputBox: async (options: InputOptions): Promise<string | undefined> => {
    const answer = state.answers.shift();
    if (!answer) throw new Error(`no answer for the input: ${options.prompt}`);
    return answer.input?.(options);
  },
  showWarningMessage: async (message: string): Promise<undefined> => {
    state.warnings.push(message);
    return undefined;
  },
  showQuickPick: async (items: unknown[], options: PickOptions): Promise<unknown> => {
    const answer = state.answers.shift();
    if (!answer) throw new Error(`no answer for the list: ${options.title ?? options.placeHolder}`);
    return answer.pick?.(items, options);
  },
};

export interface PickOptions {
  title?: string;
  placeHolder?: string;
}
export interface InputOptions {
  prompt?: string;
  value?: string;
  validateInput?: (v: string) => string | undefined;
}
/** The user's next answer, to a list or to a text box. */
export interface Answer {
  pick?: (items: any[], options: PickOptions) => unknown; // eslint-disable-line @typescript-eslint/no-explicit-any
  input?: (options: InputOptions) => string | undefined;
}

export class McpStdioServerDefinition {
  cwd?: Uri;
  constructor(
    readonly label: string,
    readonly command: string,
    readonly args: string[],
    readonly env: Record<string, string>,
    readonly version: string,
  ) {}
}

export interface McpProvider {
  onDidChangeMcpServerDefinitions: (l: () => void) => Disposable;
  provideMcpServerDefinitions: () => McpStdioServerDefinition[];
}

export const lm = {
  registerMcpServerDefinitionProvider: (id: string, provider: McpProvider): Disposable => {
    state.mcp.set(id, provider);
    return new Disposable(() => state.mcp.delete(id));
  },
};

export const commands = {
  registerCommand: (id: string, run: (...args: unknown[]) => unknown): Disposable => {
    state.commands.set(id, run);
    return new Disposable(() => state.commands.delete(id));
  },
  executeCommand: async (command: string, ...args: unknown[]): Promise<void> => {
    if (command === 'setContext') state.context.set(args[0] as string, args[1]);
    if (command === 'vscode.diff') {
      const [left, right, title] = args as [Uri, Uri, string];
      state.tabs.push({ input: new TabInputTextDiff(left, right) });
      state.diffs.push({
        title,
        before: state.provider?.provideTextDocumentContent(left) ?? '',
        after: state.provider?.provideTextDocumentContent(right) ?? '',
      });
    }
  },
};

export const languages = {
  createDiagnosticCollection: () => ({
    clear: () => state.problems.clear(),
    set: (uri: Uri, list: Diagnostic[]) => state.problems.set(uri.fsPath, list),
    dispose: () => state.problems.clear(),
  }),
};
