import { Component, inject, signal } from '@angular/core';
import { Router, ActivatedRoute } from '@angular/router';
import { AuthService } from '../../core/auth/auth';

@Component({
  selector: 'app-login',
  templateUrl: './login.html',
  styleUrl: './login.scss',
})
export class Login {
  private auth = inject(AuthService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);

  protected username = signal('');
  protected password = signal('');
  protected submitting = signal(false);
  protected error = signal<string | null>(null);

  protected async submit(): Promise<void> {
    if (!this.username().trim() || !this.password() || this.submitting()) return;
    this.submitting.set(true);
    this.error.set(null);

    const res = await this.auth.login(this.username().trim(), this.password());
    if (res.ok) {
      const redirect = this.route.snapshot.queryParamMap.get('redirect') || '/';
      this.router.navigateByUrl(redirect);
    } else {
      this.error.set(res.error ?? 'Login failed.');
    }
    this.submitting.set(false);
  }
}