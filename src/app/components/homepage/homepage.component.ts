import { FormsModule, NgForm } from '@angular/forms';
import { Component } from '@angular/core';
import { ApiService } from '../../../service/api.service';
@Component({
  selector: 'app-homepage',
  standalone: true,
  imports: [FormsModule],
  templateUrl: './homepage.component.html',
  styleUrls: ['./homepage.component.scss']
})
export class HomepageComponent {
  formData = {
    name: '',
    email: '',
    message: ''
  };
  isLoading = false;
  feedback = '';
  readonly year = new Date().getFullYear();
  
  constructor(private apiService: ApiService) {}

  async onSubmit(form: NgForm) {
    if (form.invalid || this.isLoading) return;
    this.isLoading = true;
    this.feedback = '';
    try {
      await this.apiService.callApi(this.formData);
      form.resetForm({ name: '', email: '', message: '' });
      this.feedback = 'Thanks! Your message has been sent.';
    } catch {
      this.feedback = 'Your message could not be sent. Please try again or use the email link.';
    } finally {
      this.isLoading = false;
    }
  }
}
