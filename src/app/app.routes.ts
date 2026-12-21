import { Routes } from '@angular/router';
import { HomepageComponent } from './components/homepage/homepage.component';

export const routes: Routes = [
  { path: '', component: HomepageComponent },
  {
    path: 'storage',
    title: 'File Storage | Biraj Tiwari',
    loadComponent: () => import('./storage/storage.component').then(m => m.StorageComponent)
  },
  {
    path: 'projects/storage',
    title: 'Resumable uploads with Amazon S3 | Biraj Tiwari',
    loadComponent: () => import('./components/storage-project.component').then(m => m.StorageProjectComponent)
  },
  { path: '**', redirectTo: '' }
];