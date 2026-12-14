import { workbenchHost as desktopBridge } from './workbench-host';
import { exactSymbol } from './symbols';

export interface SymbolNote {
  id: string;
  symbol: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
  version: number;
}

export type SymbolNoteDraft = Pick<SymbolNote, 'id' | 'symbol' | 'title' | 'body'> & { version?: number };

export interface SymbolNotesStore {
  list(symbol?: string): Promise<SymbolNote[]>;
  symbols(): Promise<string[]>;
  save(draft: SymbolNoteDraft): Promise<SymbolNote>;
  remove(id: string, version: number): Promise<void>;
}

const storageKey = 'local-indicator-workbench.symbol-notes.v1';

function noteError(error: unknown): Error {
  const code = error instanceof Error ? error.message : error;
  return new Error(code === 'noteConflict' || code === 'invalidNote' ? code : 'noteStorageError');
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value) && /[A-Za-z0-9]/.test(value);
}

function positiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1;
}

function readDraft(value: unknown): SymbolNoteDraft | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const { id, symbol, title, body, version } = value as Partial<Record<keyof SymbolNoteDraft, unknown>>;
  if (!validId(id) || typeof symbol !== 'string' || typeof title !== 'string' || typeof body !== 'string'
    || title.length > 120 || body.length > 20_000 || title.includes('\0') || body.includes('\0')
    || (!title.trim() && !body.trim()) || (version !== undefined && !positiveInteger(version))) return;
  const canonical = exactSymbol(symbol);
  if (!canonical) return;
  return { id, symbol: canonical, title, body, ...(version === undefined ? {} : { version }) };
}

function readNote(value: unknown): SymbolNote | undefined {
  const draft = readDraft(value);
  if (!draft?.version) return;
  const { createdAt, updatedAt } = value as Partial<Record<'createdAt' | 'updatedAt', unknown>>;
  if (!positiveInteger(createdAt) || !positiveInteger(updatedAt) || updatedAt < createdAt) return;
  return { ...draft, version: draft.version, createdAt, updatedAt };
}

function readNotes(value: unknown): SymbolNote[] {
  if (!Array.isArray(value)) throw noteError('noteStorageError');
  const seen = new Set<string>();
  const notes = value.map((candidate) => {
    const note = readNote(candidate);
    if (!note || seen.has(note.id)) throw noteError('noteStorageError');
    seen.add(note.id);
    return note;
  });
  return notes.sort((left, right) => right.updatedAt - left.updatedAt || (left.id < right.id ? -1 : 1));
}

function readBrowserNotes(): SymbolNote[] {
  try {
    return readNotes(JSON.parse(localStorage.getItem(storageKey) ?? '[]'));
  } catch {
    throw noteError('noteStorageError');
  }
}

function writeBrowserNotes(notes: SymbolNote[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(notes));
  } catch {
    throw noteError('noteStorageError');
  }
}

async function browserTransaction<T>(write: () => T): Promise<T> {
  try {
    if (navigator.locks) return await navigator.locks.request(storageKey, write);
    return write();
  } catch (error) {
    throw noteError(error);
  }
}

async function invoke(command: string, args: Record<string, unknown>): Promise<unknown> {
  try {
    return await desktopBridge!.core.invoke<unknown>(command, args);
  } catch (error) {
    throw noteError(error);
  }
}

export function createSymbolNotesStore(): SymbolNotesStore {
  return {
    async list(input) {
      const symbol = typeof input === 'string' ? exactSymbol(input) : undefined;
      if (input !== undefined && !symbol) throw noteError('invalidNote');
      if (!desktopBridge) return readBrowserNotes().filter((note) => !symbol || note.symbol === symbol);
      const notes = readNotes(await invoke('list_symbol_notes', symbol ? { symbol } : {}));
      if (symbol && notes.some((note) => note.symbol !== symbol)) throw noteError('noteStorageError');
      return notes;
    },
    async symbols() {
      if (!desktopBridge) return [...new Set(readBrowserNotes().map(({ symbol }) => symbol))].sort();
      const rows = await invoke('list_symbol_note_symbols', {});
      if (!Array.isArray(rows)) throw noteError('noteStorageError');
      const symbols = rows.map((value: unknown) => {
        const symbol = typeof value === 'string' && exactSymbol(value);
        if (!symbol) throw noteError('noteStorageError');
        return symbol;
      });
      return [...new Set(symbols)].sort();
    },
    async save(value) {
      const note = readDraft(value);
      if (!note || note.version === Number.MAX_SAFE_INTEGER) throw noteError('invalidNote');
      const version = (note.version ?? 0) + 1;
      if (desktopBridge) {
        const saved = readNote(await invoke('save_symbol_note', { note }));
        if (!saved || saved.id !== note.id || saved.symbol !== note.symbol || saved.version !== version) throw noteError('noteStorageError');
        return saved;
      }
      return browserTransaction(() => {
        const notes = readBrowserNotes();
        const index = notes.findIndex(({ id }) => id === note.id);
        const prior = notes[index];
        if (prior?.version !== note.version || (prior && prior.symbol !== note.symbol)) throw noteError('noteConflict');
        const now = Math.max(Date.now(), prior ? prior.updatedAt + 1 : 0);
        if (!positiveInteger(now)) throw noteError('noteStorageError');
        const saved: SymbolNote = { ...note, version, createdAt: prior?.createdAt ?? now, updatedAt: now };
        if (prior) notes[index] = saved;
        else notes.push(saved);
        writeBrowserNotes(notes);
        return saved;
      });
    },
    async remove(id, version) {
      if (!validId(id) || !positiveInteger(version)) throw noteError('invalidNote');
      if (desktopBridge) {
        await invoke('delete_symbol_note', { id, version });
        return;
      }
      await browserTransaction(() => {
        const notes = readBrowserNotes();
        if (notes.find((note) => note.id === id)?.version !== version) throw noteError('noteConflict');
        writeBrowserNotes(notes.filter((note) => note.id !== id));
      });
    },
  };
}
