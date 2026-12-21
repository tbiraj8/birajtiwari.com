import { Component, Input } from '@angular/core';
import { DecimalPipe } from '@angular/common';

export interface TrafficDay {
  date: string;
  requests: number | null;
  downloaded: number | null;
}

@Component({
  selector: 'app-traffic',
  imports: [DecimalPipe],
  template: `
    <p>Last 14 complete days in UTC. Requests include assets and bots. A dash means no data.</p>
    <h2>{{ week === null ? 'Incomplete data' : (week | number) + ' requests' }}</h2>
    <p>Last 7 days · Previous 7 days {{ previous === null ? '—' : (previous | number) }}</p>
    <table>
      <thead><tr><th>Day</th><th>Requests</th><th>Downloads (MB)</th></tr></thead>
      <tbody>
        @for (day of days; track day.date) {
          <tr>
            <th scope="row"><time [attr.datetime]="day.date">{{ day.date.slice(5) }}</time></th>
            <td><span [style.width.%]="100 * (day.requests ?? 0) / peak"></span>
              {{ day.requests === null ? '—' : (day.requests | number) }}</td>
            <td>{{ day.downloaded === null ? '—' : (day.downloaded / 1000000 | number:'1.0-2') }}</td>
          </tr>
        }
      </tbody>
    </table>
  `,
  styles: `
    :host {display:block;max-width:48rem}
    table {width:100%;border-collapse:collapse;font-size:.87rem;font-variant-numeric:tabular-nums}
    th,td {padding:.55rem .25rem;text-align:right;border-bottom:1px solid #8883}
    th:first-child {text-align:left;white-space:nowrap}
    td:nth-child(2) {position:relative;width:48%}
    span {position:absolute;left:0;top:15%;height:70%;background:#398aff30;border-radius:4px}
  `
})
export class TrafficComponent {
  @Input({required:true}) days: TrafficDay[] = [];
  get peak() { return Math.max(1, ...this.days.map(day => day.requests ?? 0)); }
  get week() { return this.total(this.days.slice(-7)); }
  get previous() { return this.total(this.days.slice(-14, -7)); }

  private total(days: TrafficDay[]) {
    if (days.length !== 7 || days.some(day => day.requests === null)) return null;
    return days.reduce((sum, day) => sum + (day.requests ?? 0), 0);
  }
}
