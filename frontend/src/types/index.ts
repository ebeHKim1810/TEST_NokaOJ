export type Role = 'admin' | 'teacher' | 'student';
export type Difficulty = 'easy' | 'medium' | 'hard';
export type Visibility = 'public' | 'private' | 'hidden' | 'classroom';
export type SubmissionRetentionMode = 'latest' | 'best';
export type LanguageId = 'cpp17' | 'cpp20' | 'python3';

export interface AllowedUserItem {
  id: number;
  username: string;
  full_name: string;
  email?: string;
}

export interface User {
  id: number;
  username: string;
  email: string;
  full_name: string;
  roles: Role[];
  role?: Role;
  is_active?: boolean;
  created_at?: string;
  stats?: {
    solved_count: number;
    submission_count: number;
  };
}

export interface ProblemSample {
  input: string;
  output: string;
  explanation: string;
}

export interface ProblemSummary {
  id: number;
  code: string;
  title: string;
  difficulty: Difficulty;
  points: number;
  visibility: Visibility;
  submission_retention_mode?: SubmissionRetentionMode;
  enable_autocomplete?: boolean;
  allowed_user_count?: number;
  created_by?: number | null;
  time_limit_ms: number;
  memory_limit_mb: number;
  tags: string[];
  ac_count: number;
  submission_count: number;
  ac_rate: number;
  user_status: 'solved' | 'attempted' | 'unsolved';
}

export interface ProblemDetail extends ProblemSummary {
  statement_md: string;
  input_description: string;
  output_description: string;
  constraints_md: string;
  sample_input: string;
  sample_output: string;
  explanation?: string | null;
  checker_type: 'standard' | 'strict' | 'float_tol' | 'custom';
  checker_language?: 'python3' | 'cpp17' | 'cpp20';
  checker_source?: string;
  testcase_count: number;
  samples: ProblemSample[];
  recent_submissions: SubmissionSummary[];
  allowed_users?: AllowedUserItem[];
  allowed_user_ids?: number[];
  block_old_code?: boolean;
}

export interface AutoImportProblemResult {
  title: string;
  description: string;
  input_description: string;
  output_description: string;
  constraints: string;
  samples?: ProblemSample[];
  sample_input: string;
  sample_output: string;
  explanation: string;
  time_limit_ms: number;
  memory_limit_mb: number;
}

export interface TestcaseGroup {
  id: number;
  problem_id: number;
  name: string;
  points: number;
  order_index: number;
}

export interface TestcaseItem {
  id: number;
  problem_id: number;
  group_id: number | null;
  name: string;
  input_size_bytes: number;
  output_size_bytes: number;
  is_sample: boolean;
  is_hidden: boolean;
  order_index: number;
  input_preview?: string;
  output_preview?: string;
  input_data?: string;
  expected_output?: string;
}

export interface GeneratedTestItemPreview {
  index: number;
  name: string;
  profile: string;
  status: 'SUCCESS' | 'FAILED';
  input_preview: string;
  output_preview: string;
  input_size_bytes: number;
  output_size_bytes: number;
  execution_time_ms: number;
  memory_kb: number;
  error: string;
}

export interface GenerationBatchResponse {
  batch_id: string;
  problem_id: number;
  mode: string;
  requested_count: number;
  success_count: number;
  failed_count: number;
  duration_ms: number;
  seed: number;
  reference_compile_error: string;
  generator_compile_error: string;
  items: GeneratedTestItemPreview[];
}

export interface CustomRunResponse {
  status: 'OK' | 'CE' | 'TLE' | 'RTE' | 'MLE' | 'OLE' | string;
  verdict: string;
  stdout: string;
  stderr: string;
  compile_output: string;
  time_ms: number;
  execution_time_ms: number;
  memory_kb: number;
  memory_used_mb: number;
  is_matched: boolean | null;
  truncated?: boolean;
  message?: string;
}

export interface SubmissionSummary {
  id: number;
  user_id: number;
  username: string;
  problem_id: number;
  problem_code: string;
  problem_title: string;
  contest_id?: number | null;
  language: LanguageId;
  status: string;
  verdict: string;
  score: number;
  max_score: number;
  execution_time_ms: number;
  memory_kb: number;
  created_at: string;
  code_blocked?: boolean;
}

export interface ProctoringConfig {
  disable_copy: boolean;
  internal_paste_only: boolean;
  detect_multi_device: boolean;
  save_submission_history: boolean;
  track_tab_focus: boolean;
  track_network: boolean;
}

export type ProctoringEventType =
  | 'TAB_SWITCH'
  | 'WINDOW_BLUR'
  | 'EXIT_FULLSCREEN'
  | 'PAGE_LEAVE'
  | 'PAGE_RETURN'
  | 'NETWORK_OFFLINE'
  | 'NETWORK_ONLINE'
  | 'MULTI_DEVICE'
  | 'EXTERNAL_PASTE_BLOCKED';

export interface ProctoringEventInput {
  event_type: ProctoringEventType;
  duration_seconds?: number;
  details?: string;
  created_at: string;
}

export interface ProctoringSummaryItem {
  user_id: number;
  rank: number;
  username: string;
  full_name: string;
  display_name: string;
  solved_count: number;
  total_score: number;
  total_penalty: number;
  submission_count: number;
  tab_switch_count: number;
  window_blur_count: number;
  exit_fullscreen_count: number;
  total_away_seconds: number;
  network_offline_count: number;
  multi_device_count: number;
  external_paste_count: number;
  total_events: number;
  last_event_at?: string | null;
}

export interface ProctoringSummaryResponse {
  contest: {
    id: number;
    title: string;
    start_time: string;
    end_time: string;
    status: string;
    penalty_minutes: number;
    proctoring_config: ProctoringConfig;
    created_by?: number | null;
  };
  problems: Array<{
    problem_id: number;
    label: string;
    points: number;
    code: string;
    title: string;
  }>;
  totals: {
    total_participants: number;
    total_log_count: number;
    flagged_tab_switch_users: number;
    flagged_blur_users: number;
    flagged_fullscreen_users: number;
    flagged_multi_device_users: number;
    flagged_external_paste_users: number;
    flagged_offline_users: number;
    total_away_seconds_all: number;
  };
  items: ProctoringSummaryItem[];
  can_delete_logs: boolean;
  delete_confirm_code: string;
}

export interface TimelineEventItem {
  uid: string;
  kind: 'proctoring' | 'submission';
  event_type: string;
  label: string;
  duration_seconds: number;
  device_info: string;
  details: string;
  created_at: string;
  submission_id?: number;
  problem_label?: string;
  problem_code?: string;
  problem_title?: string;
  language?: string;
  verdict?: string;
  score?: number;
  max_score?: number;
}

export interface StudentSubmissionHistoryItem {
  id: number;
  problem_id: number;
  problem_label: string;
  problem_code: string;
  problem_title: string;
  language: string;
  status: string;
  verdict: string;
  score: number;
  max_score: number;
  execution_time_ms: number;
  memory_kb: number;
  memory_used_mb: number;
  created_at: string;
}

export interface StudentTimelineResponse {
  contest_id: number;
  contest_title: string;
  user: {
    id: number;
    username: string;
    full_name: string;
    display_name: string;
    email: string;
  };
  summary: {
    rank: number;
    solved_count: number;
    total_score: number;
    total_penalty: number;
    submission_count: number;
    tab_switch_count: number;
    window_blur_count: number;
    exit_fullscreen_count: number;
    total_away_seconds: number;
    network_offline_count: number;
    multi_device_count: number;
    external_paste_count: number;
    total_events: number;
  };
  devices: string[];
  timeline: TimelineEventItem[];
  submissions: StudentSubmissionHistoryItem[];
}

export interface ContestItem {
  id: number;
  title: string;
  description: string;
  start_time: string;
  end_time: string;
  visibility: Visibility;
  status: 'UPCOMING' | 'RUNNING' | 'ENDED';
  participant_count: number;
  is_registered: boolean;
  is_hidden?: boolean;
  block_old_code?: boolean;
  is_restricted?: boolean;
  has_password?: boolean;
  password_verified?: boolean;
  requires_password?: boolean;
  password?: string | null;
  proctoring_config?: ProctoringConfig;
  penalty_minutes: number;
  freeze_before_end_minutes: number;
}

export interface StorageMetric {
  provider: string;
  bucket?: string;
  used_bytes: number;
  limit_bytes: number;
  remaining_bytes: number;
  percent_used: number;
  total_objects?: number;
  error?: string | null;
}

export interface AdminStorageStats {
  database: StorageMetric;
  r2: StorageMetric;
  cached_at: string;
  cache_ttl_seconds: number;
}

export interface ClassroomItem {
  id: number;
  name: string;
  description: string;
  join_code: string;
  teacher_username?: string;
  teacher_name?: string;
  student_count: number;
  assignment_count: number;
}
