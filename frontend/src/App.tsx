import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppProvider } from './stores/AppContext';
import { MainLayout } from './layouts/MainLayout';
import { lazyPage, preloadWhenIdle } from './lazyPages';

const loadHome = () => import('./pages/HomePage');
const loadAuth = () => import('./pages/AuthPages');
const loadProblemset = () => import('./pages/ProblemsetPage');
const loadProblemDetail = () => import('./pages/ProblemDetailPage');
const loadSubmissions = () => import('./pages/SubmissionsPage');
const loadContests = () => import('./pages/ContestsPage');
const loadClassrooms = () => import('./pages/ClassroomsPage');
const loadAdminDashboard = () => import('./pages/AdminDashboardPage');
const loadAdminProblems = () => import('./pages/AdminProblemManagerPage');

const HomePage = lazyPage(loadHome, 'HomePage');
const LoginPage = lazyPage(loadAuth, 'LoginPage');
const RegisterPage = lazyPage(loadAuth, 'RegisterPage');
const ProblemsetPage = lazyPage(loadProblemset, 'ProblemsetPage');
const ProblemDetailPage = lazyPage(loadProblemDetail, 'ProblemDetailPage');
const SubmissionsPage = lazyPage(loadSubmissions, 'SubmissionsPage');
const SubmissionDetailPage = lazyPage(loadSubmissions, 'SubmissionDetailPage');
const ContestsPage = lazyPage(loadContests, 'ContestsPage');
const ContestDetailPage = lazyPage(loadContests, 'ContestDetailPage');
const ClassroomsPage = lazyPage(loadClassrooms, 'ClassroomsPage');
const ClassroomDetailPage = lazyPage(loadClassrooms, 'ClassroomDetailPage');
const AdminDashboardPage = lazyPage(loadAdminDashboard, 'AdminDashboardPage');
const AdminProblemManagerPage = lazyPage(loadAdminProblems, 'AdminProblemManagerPage');

export const App: React.FC = () => {
  useEffect(() => {
    // The pages students use; admin pages load only when opened.
    preloadWhenIdle([loadContests, loadProblemset, loadProblemDetail, loadSubmissions, loadHome, loadClassrooms]);
  }, []);

  return (
    <AppProvider>
      <BrowserRouter>
        <Routes>
          <Route element={<MainLayout />}>
            <Route path="/" element={<HomePage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/problems" element={<ProblemsetPage />} />
            <Route path="/problems/:codeOrId" element={<ProblemDetailPage />} />
            <Route path="/submissions" element={<SubmissionsPage />} />
            <Route path="/submissions/:id" element={<SubmissionDetailPage />} />
            <Route path="/contests" element={<ContestsPage />} />
            <Route path="/contests/:id" element={<ContestDetailPage />} />
            <Route path="/classrooms" element={<ClassroomsPage />} />
            <Route path="/classrooms/:id" element={<ClassroomDetailPage />} />
            <Route path="/admin" element={<AdminDashboardPage initialTab="overview" />} />
            <Route path="/admin/users" element={<AdminDashboardPage initialTab="users" />} />
            <Route path="/admin/problems/new" element={<AdminProblemManagerPage />} />
            <Route path="/admin/problems/:id/edit" element={<AdminProblemManagerPage />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        </Routes>
      </BrowserRouter>
    </AppProvider>
  );
};

export default App;
