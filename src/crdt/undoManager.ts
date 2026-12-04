import * as Y from 'yjs';
import { getItemsMap } from './docSchema';

export interface UndoState {
  canUndo: boolean;
  canRedo: boolean;
  undoCount: number;
  redoCount: number;
}

export class PersonalUndoController {
  private manager: Y.UndoManager;
  private listeners = new Set<(state: UndoState) => void>();

  constructor(doc: Y.Doc, localOrigin: symbol) {
    const itemsMap = getItemsMap(doc);
    this.manager = new Y.UndoManager([itemsMap], {
      trackedOrigins: new Set([localOrigin]),
      captureTimeout: 400,
    });

    const emit = () => {
      const state = this.getState();
      for (const listener of this.listeners) {
        listener(state);
      }
    };

    this.manager.on('stack-item-added', emit);
    this.manager.on('stack-item-popped', emit);
    this.manager.on('stack-cleared', emit);
  }

  getState(): UndoState {
    return {
      canUndo: this.manager.canUndo(),
      canRedo: this.manager.canRedo(),
      undoCount: this.manager.undoStack.length,
      redoCount: this.manager.redoStack.length,
    };
  }

  subscribe(listener: (state: UndoState) => void): () => void {
    this.listeners.add(listener);
    listener(this.getState());
    return () => {
      this.listeners.delete(listener);
    };
  }

  undo(): boolean {
    if (!this.manager.canUndo()) return false;
    this.manager.undo();
    return true;
  }

  redo(): boolean {
    if (!this.manager.canRedo()) return false;
    this.manager.redo();
    return true;
  }

  stopCapturing(): void {
    this.manager.stopCapturing();
  }

  destroy(): void {
    this.manager.destroy();
    this.listeners.clear();
  }
}
