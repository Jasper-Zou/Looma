import {
  toDisposable,
  type Disposable,
  type IContextKeyService,
  type IModalHostService,
  type ModalDescriptor,
} from '@looma/plugin-sdk';

export class ModalHostService implements IModalHostService {
  private active: ModalDescriptor | null = null;
  private readonly listeners = new Set<(modal: ModalDescriptor | null) => void>();

  constructor(private readonly contextKeys: IContextKeyService) {
    this.contextKeys.set('modalOpen', false);
  }

  open(modal: ModalDescriptor): void {
    this.active = modal;
    this.contextKeys.set('modalOpen', true);
    this.contextKeys.set('activeModalId', modal.id);
    this.notify();
  }

  close(modalId?: string): void {
    if (!this.active) return;
    if (modalId && this.active.id !== modalId) return;
    this.active = null;
    this.contextKeys.set('modalOpen', false);
    this.contextKeys.set('activeModalId', null);
    this.notify();
  }

  getActiveModal(): ModalDescriptor | null {
    return this.active;
  }

  onDidChange(listener: (modal: ModalDescriptor | null) => void): Disposable {
    this.listeners.add(listener);
    return toDisposable(() => this.listeners.delete(listener));
  }

  private notify(): void {
    for (const fn of [...this.listeners]) fn(this.active);
  }
}
