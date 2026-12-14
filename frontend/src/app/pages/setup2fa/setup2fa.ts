import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { HlmButtonImports } from '@spartan-ng/helm/button';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInputImports } from '@spartan-ng/helm/input';
import { Api, errorMessage } from '../../core/api';
import { Session } from '../../core/session';

@Component({
  selector: 'app-setup2fa',
  imports: [HlmButtonImports, HlmCardImports, HlmFieldImports, HlmInputImports],
  templateUrl: './setup2fa.html',
})
export class Setup2fa {
  private readonly api = inject(Api);
  private readonly session = inject(Session);
  private readonly router = inject(Router);

  readonly secret = signal('');
  readonly qrCode = signal('');
  readonly code = signal('');
  readonly backupCodes = signal<string[]>([]);
  readonly step = signal<'verify' | 'done'>('verify');
  readonly error = signal('');
  readonly busy = signal(false);

  constructor() {
    void this.generate();
  }

  async verify(event: Event): Promise<void> {
    event.preventDefault();
    this.error.set('');
    const value = this.code().trim();
    if (!value) {
      this.error.set('Enter the code from your authenticator.');
      return;
    }
    this.busy.set(true);
    try {
      const result = await this.api.setup2fa('verify', value);
      this.backupCodes.set(result.backup_codes ?? []);
      this.step.set('done');
      await this.session.fetchMe();
    } catch (err) {
      this.error.set(errorMessage(err));
    } finally {
      this.busy.set(false);
    }
  }

  async finish(): Promise<void> {
    await this.router.navigateByUrl('/');
  }

  private async generate(): Promise<void> {
    try {
      const result = await this.api.setup2fa('generate');
      this.secret.set(result.secret ?? '');
      this.qrCode.set(result.qr_code ?? '');
    } catch (err) {
      this.error.set(errorMessage(err));
    }
  }
}
