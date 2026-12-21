import { Component } from '@angular/core';
import { Navigation } from './navigation';

@Component({
  imports: [Navigation],
  template: `
    <portfolio-nav />
    <main>
      <header>
        <p class="label">Software engineer</p>
        <h1>Biraj Tiwari</h1>
        <p class="lead">I build tools for evaluating AI agents. Previously, I designed a platform that processes over 10 million trades a day.</p>
        <div class="actions">
          <a href="/Biraj-Tiwari-Resume.pdf">Full résumé PDF ↓</a>
          <button (click)="print()">Print this view</button>
          <a href="/#contact">Contact</a>
          <a href="https://www.linkedin.com/in/tbiraj/">LinkedIn ↗</a>
        </div>
        <p class="paper">www.birajtiwari.com · linkedin.com/in/tbiraj</p>
      </header>
      <div class="filters" role="group" aria-label="Highlight experience by role">
        @for (option of options; track option) {
          <button [attr.aria-pressed]="focus === option" (click)="focus = option">{{ option }}</button>
        }
      </div>
      <div aria-live="polite">
        <h2>{{ focus }}</h2>
        <p class="skills">{{ skills[focus] }}</p>
        @for (job of roles; track job.title) {
          @if (focus !== 'AI platforms' || job.ai) {
            <article>
              <div><strong>{{ job.company }}</strong><small>{{ job.date }}</small></div>
              <div>
                <h3>{{ job.title }}</h3>
                <ul>
                  @if (focus !== 'Backend & cloud' && job.ai) {
                    @for (item of job.ai; track item) { <li>{{ item }}</li> }
                  }
                  @if (focus !== 'AI platforms') {
                    @for (item of job.backend; track item) { <li>{{ item }}</li> }
                  }
                </ul>
              </div>
            </article>
          }
        }
      </div>
      <section>
        <h2>Education</h2>
        <p>Georgia Institute of Technology · MS in Computer Science, expected December 2028</p>
        <p>University of New Mexico · BS in Computer Science, May 2021</p>
      </section>
    </main>
  `,
  styleUrl: './recruiter.scss'
})
export class RecruiterComponent {
  readonly options = ['All experience', 'AI platforms', 'Backend & cloud'] as const;
  focus: typeof this.options[number] = 'All experience';
  readonly skills = {
    'All experience': 'Python · Go · Java · TypeScript · SQL · AWS · Docker · GitHub Actions',
    'AI platforms': 'Amazon Bedrock · LiteLLM · Agent evaluation · Python · OIDC',
    'Backend & cloud': 'Java · Go · Spring Boot · AWS Lambda · ECS · SQS · DynamoDB · Aurora PostgreSQL · OpenTelemetry'
  };
  readonly roles = [
    {
      company: 'Vanguard Group', date: 'May 2026 – Present', title: 'Cloud Engineer · AI Platform',
      ai: [
        'Released vgbench, a CLI that runs agent simulations, scores responses and reports regressions locally and in CI.',
        'Automated nightly and on-demand evaluations with GitHub Actions, Okta SSO and OIDC.'
      ],
      backend: [
        'Led the enterprise LLM gateway expansion into Europe and Asia using AWS load balancers and Route 53.',
        'Designed private network paths and IAM controls to keep prompts off the public internet.'
      ]
    },
    {
      company: 'Vanguard Group', date: 'Jan 2023 – May 2026', title: 'Software Engineer · Trade Processing',
      backend: [
        'Designed a platform processing 10M+ trades a day and over $10B in daily notional value. Automated checks and routing reduced manual intervention by 70%.',
        'Cut infrastructure costs by 50% by moving to microservices with multi-region failover.',
        'Standardized delivery across 120+ repositories, moving releases from monthly to weekly.'
      ]
    },
    {
      company: 'Caterpillar', date: 'Jun 2021 – Jan 2023', title: 'Software Engineer · Fleet Services',
      backend: [
        'Built fleet and field management services supporting 99.9% uptime.',
        'Reduced page load times by 40% on a platform handling 1M+ daily transactions.'
      ]
    }
  ];
  print() { window.print(); }
}
