import { Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCopy, lucideShieldCheck, lucideShieldOff } from '@ng-icons/lucide';
import { FormField, FormRoot, form, required, submit } from '@angular/forms/signals';
import { toast } from '@spartan-ng/brain/sonner';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../../core/api';
import type { AccountProfile } from '../../core/models';
import { Session } from '../../core/session';
import { Status, initials } from '../../shared/kit';

@Component({
  selector: 'app-account',
  imports: [
    FormField,
    FormRoot,
    RouterLink,
    NgIcon,
    HlmButtonImports,
    HlmCardImports,
    HlmFieldImports,
    HlmInputImports,
    Status,
  ],
  providers: [provideIcons({ lucideCopy, lucideShieldCheck, lucideShieldOff })],
  templateUrl: './account.html',
})
export class Account {
  readonly session = inject(Session);
  private readonly api = inject(Api);

  readonly profile = signal<AccountProfile | null>(null);
  readonly passwordModel = signal({ current: '', next: '' });
  readonly passwordForm = form(this.passwordModel, (path) => {
    required(path.current, { message: 'Current password is required.' });
    required(path.next, { message: 'New password is required.' });
  });
  readonly mfaPassword = signal('');
  readonly backupCodes = signal<string[]>([]);
  readonly error = signal('');
  readonly letters = computed(() => initials(this.session.user()?.name || this.session.user()?.email));

  async copyCodes(): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.backupCodes().join(String.fromCharCode(10)));
      toast.success('Backup codes copied');
    } catch {
      toast.error('Copy failed');
    }
  }

  constructor() {
    void this.load();
  }

  async changePassword(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set('');
    await submit(this.passwordForm, async () => {
      try {
        await this.api.changePassword(this.passwordModel().current, this.passwordModel().next);
        this.passwordModel.set({ current: '', next: '' });
        toast.success('Password updated');
      } catch (err) {
        toast.error(errorMessage(err));
      }
    });
  }

  async disable2fa(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.mfaPassword()) return;
    try {
      await this.api.disable2fa(this.mfaPassword());
      this.mfaPassword.set('');
      toast.success('Two-factor authentication disabled');
      await this.load();
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  async regenerate(event: Event): Promise<void> {
    event.preventDefault();
    if (!this.mfaPassword()) return;
    try {
      const result = await this.api.regenerateBackupCodes(this.mfaPassword());
      this.backupCodes.set(result.backup_codes ?? []);
      this.mfaPassword.set('');
      toast.success('Backup codes regenerated');
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  private async load(): Promise<void> {
    try {
      this.profile.set(await this.api.account());
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
