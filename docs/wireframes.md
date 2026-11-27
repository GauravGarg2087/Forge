# Forge – Detailed Wireframes

These wireframes describe the proposed user interface and the main workflows of Forge. They cover the journey from authentication and onboarding to workspace creation, project management, task collaboration, GitHub integration and account settings.

They represent the initial layout and functionality of the application. Visual styling and detailed interactions will be refined during frontend development.

---

## 1. Authentication

### 1.1 Login Screen

```text
+------------------------------------------------------------------+
|                                                                  |
|                           FORGE                                  |
|                Project Management & Collaboration                |
|                                                                  |
|                                                                  |
|                   Welcome Back                                   |
|              Sign in to continue to Forge                        |
|                                                                  |
|              Email Address                                       |
|              +--------------------------------------+            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              Password                                            |
|              +--------------------------------------+            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              [ ] Remember me                  Forgot Password?   |
|                                                                  |
|              +--------------------------------------+            |
|              |             Sign In                  |            |
|              +--------------------------------------+            |
|                                                                  |
|                         OR                                       |
|                                                                  |
|              [ Continue with Channel i ]                         |
|                                                                  |
|              Don't have an account? Sign Up                     |
|                                                                  |
+------------------------------------------------------------------+
```

**Main functionality:**
- Email and password authentication.
- Channel i OAuth authentication.
- Forgot password option.
- Account registration.
- Session management.

### 1.2 Registration Screen

```text
+------------------------------------------------------------------+
|                           FORGE                                  |
|                                                                  |
|                       Create Account                             |
|                                                                  |
|              Full Name                                           |
|              +--------------------------------------+            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              Email Address                                       |
|              +--------------------------------------+            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              Password                                            |
|              +--------------------------------------+            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              Confirm Password                                    |
|              +--------------------------------------+            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              +--------------------------------------+            |
|              |            Create Account            |            |
|              +--------------------------------------+            |
|                                                                  |
|              Already registered? Sign In                        |
|                                                                  |
+------------------------------------------------------------------+
```

**Main functionality:**
- Create an account using email and password.
- Validate registration details.
- Verify email using OTP.
- Redirect to onboarding after successful registration.

### 1.3 OTP Verification

```text
+------------------------------------------------------------------+
|                           FORGE                                  |
|                                                                  |
|                      Verify Your Email                           |
|                                                                  |
|             Enter the verification code sent to                  |
|                       user@email.com                              |
|                                                                  |
|                  +---+ +---+ +---+ +---+ +---+ +---+             |
|                  |   | |   | |   | |   | |   | |   |             |
|                  +---+ +---+ +---+ +---+ +---+ +---+             |
|                                                                  |
|                  [       Verify Account       ]                  |
|                                                                  |
|                  Didn't receive the code?                        |
|                         Resend OTP                                |
|                                                                  |
+------------------------------------------------------------------+
```

---

## 2. User Onboarding

### 2.1 Profile Setup

```text
+------------------------------------------------------------------+
| FORGE                                      Step 1 of 3            |
+------------------------------------------------------------------+
|                                                                  |
|                      Set Up Your Profile                         |
|                                                                  |
|                 +----------------------+                         |
|                 |                      |                         |
|                 |     Profile Photo    |                         |
|                 |                      |                         |
|                 +----------------------+                         |
|                       Upload Photo                                |
|                                                                  |
|              Display Name                                        |
|              +--------------------------------------+            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              About Me                                            |
|              +--------------------------------------+            |
|              |                                      |            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              Role / Position                                     |
|              +--------------------------------------+            |
|              | Developer / Designer / Mentor        |            |
|              +--------------------------------------+            |
|                                                                  |
|              [ Skip ]                          [ Continue ]      |
|                                                                  |
+------------------------------------------------------------------+
```

### 2.2 Workspace Setup

```text
+------------------------------------------------------------------+
| FORGE                                      Step 2 of 3            |
+------------------------------------------------------------------+
|                                                                  |
|                    Set Up Your Workspace                         |
|                                                                  |
|              A workspace is where your team                      |
|              organises projects and collaboration.               |
|                                                                  |
|              Workspace Name                                     |
|              +--------------------------------------+            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              Workspace Description                               |
|              +--------------------------------------+            |
|              |                                      |            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              Workspace Visibility                                |
|              ( ) Private                                         |
|              ( ) Organisation                                    |
|                                                                  |
|              [ Create Workspace ]                                 |
|                                                                  |
|              [ Join Existing Workspace Instead ]                 |
|                                                                  |
+------------------------------------------------------------------+
```

### 2.3 Invite Team Members

```text
+------------------------------------------------------------------+
| FORGE                                      Step 3 of 3            |
+------------------------------------------------------------------+
|                                                                  |
|                    Invite Your Team                               |
|                                                                  |
|              Add people who will collaborate                     |
|              in your workspace.                                  |
|                                                                  |
|              Email Address                                       |
|              +--------------------------------------+            |
|              |                                      |            |
|              +--------------------------------------+            |
|                                                                  |
|              Workspace Role                                      |
|              +--------------------------------------+            |
|              | Member                           v   |            |
|              +--------------------------------------+            |
|                                                                  |
|              [ + Add Another Member ]                             |
|                                                                  |
|              Pending Invitations:                                |
|              - member1@email.com              Member              |
|              - member2@email.com              Mentor              |
|                                                                  |
|              [ Skip for Now ]                [ Send Invites ]    |
|                                                                  |
+------------------------------------------------------------------+
```

After onboarding, the user is redirected to the workspace dashboard.

---

## 3. Workspace Dashboard

```text
+--------------------------------------------------------------------------+
| FORGE                         Search              Notifications   Profile|
+--------------------------------------------------------------------------+
|                                                                          |
| WORKSPACE: Development Team                          [ + New Project ]   |
|                                                                          |
+--------------------+-----------------------------------------------------+
|                    |                                                     |
| OVERVIEW           | Welcome back, Member                                |
|                    |                                                     |
| Dashboard          | +----------------+ +----------------+ +-----------+ |
| My Tasks           | | Total Projects | | My Tasks       | | Completed | |
| Projects           | |       8        | |      12        | |    24     | |
|                    | +----------------+ +----------------+ +-----------+ |
| WORKSPACE          |                                                     |
|                    | Recent Projects                                     |
| Members            |                                                     |
| Invitations        | +----------------------+ +----------------------+  |
|                    | | Website Redesign     | | Mobile Application   |  |
| INTEGRATIONS       | | 12 Tasks             | | 18 Tasks             |  |
|                    | | 4 Members            | | 6 Members            |  |
| GitHub             | | In Progress          | | In Progress          |  |
|                    | | [Open Project]       | | [Open Project]       |  |
| CHAT               | +----------------------+ +----------------------+  |
|                    |                                                     |
| Settings           | My Recent Tasks                                     |
|                    | - Implement login interface     In Progress        |
|                    | - Fix navigation issue           Todo               |
|                    | - Review pull request            In Review          |
|                    |                                                     |
+--------------------+-----------------------------------------------------+
```

**Main functionality:**
- View workspace statistics.
- Access projects and personal tasks.
- View recent activity.
- Navigate to members, chat and integrations.
- Create new projects.

---

## 4. Workspace Management

### 4.1 Create Workspace

```text
+------------------------------------------------------------------+
| Create New Workspace                                      [ X ]  |
+------------------------------------------------------------------+
|                                                                  |
| Workspace Name                                                   |
| +--------------------------------------------------------------+ |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Description                                                      |
| +--------------------------------------------------------------+ |
| |                                                              | |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Workspace Visibility                                             |
| ( ) Private       Only invited members can access               |
| ( ) Organisation  Available to organisation members             |
|                                                                  |
| Workspace Icon                                                   |
| [ Upload Icon ]                                                  |
|                                                                  |
|                       [ Cancel ] [ Create Workspace ]            |
+------------------------------------------------------------------+
```

### 4.2 Workspace Members

```text
+------------------------------------------------------------------+
| Workspace Members                              [ + Invite Member ]|
+------------------------------------------------------------------+
| Search members...                                                |
|                                                                  |
| Name             Email                 Role          Status      |
| ---------------------------------------------------------------- |
| Member 1         member1@email.com     Owner         Active      |
| Member 2         member2@email.com     Mentor        Active      |
| Member 3         member3@email.com     Developer     Active      |
| Member 4         member4@email.com     Developer     Pending     |
|                                                                  |
|                                                                  |
| Member actions:                                                  |
| - View profile                                                   |
| - Change workspace role                                          |
| - Remove from workspace                                          |
|                                                                  |
+------------------------------------------------------------------+
```

---

## 5. Project Management

### 5.1 Create Project

```text
+------------------------------------------------------------------+
| Create Project                                            [ X ]  |
+------------------------------------------------------------------+
|                                                                  |
| Project Name                                                     |
| +--------------------------------------------------------------+ |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Description                                                      |
| +--------------------------------------------------------------+ |
| |                                                              | |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Project Members                                                  |
| +--------------------------------------------------------------+ |
| | Search and select workspace members...                       | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Project Visibility                                               |
| ( ) Workspace members                                            |
| ( ) Selected members only                                        |
|                                                                  |
| Start Date                         Target Date                   |
| +----------------------+           +----------------------+     |
| |                      |           |                      |     |
| +----------------------+           +----------------------+     |
|                                                                  |
|                         [ Cancel ] [ Create Project ]             |
+------------------------------------------------------------------+
```

### 5.2 Project Overview

```text
+--------------------------------------------------------------------------+
| FORGE / Development Team / Website Redesign                               |
+--------------------------------------------------------------------------+
|                                                                          |
| Website Redesign                          [ + Add Task ] [ Project Menu ]|
|                                                                          |
| Overview | Board | List | Timeline | Chat | Members | Settings           |
|                                                                          |
+--------------------------------------------------------------------------+
|                                                                          |
| Project Description                                                     |
| Redesign the company website and improve its user experience.           |
|                                                                          |
| +----------------+ +----------------+ +----------------+                 |
| | Total Tasks    | | In Progress    | | Completed      |                 |
| |      24        | |      8         | |      10        |                 |
| +----------------+ +----------------+ +----------------+                 |
|                                                                          |
| Progress                                                                |
| [========================----------------] 60%                          |
|                                                                          |
| Milestones                                                              |
|                                                                          |
| 1. UI Design                     Completed                               |
| 2. Frontend Development          In Progress                             |
| 3. Backend Integration           Pending                                 |
|                                                                          |
| Recent Activity                                                         |
| - Member 1 created a new task                                            |
| - Member 2 completed a milestone                                         |
| - Member 3 submitted a task for review                                   |
|                                                                          |
+--------------------------------------------------------------------------+
```

### 5.3 Project Board

```text
+--------------------------------------------------------------------------+
| Website Redesign                         [ Search ] [ Filter ] [+ Task ] |
+--------------------------------------------------------------------------+
| Overview | Board | List | Timeline | Chat | Members | Settings           |
+--------------------------------------------------------------------------+
|                                                                          |
| BACKLOG             TODO              IN PROGRESS          IN REVIEW     |
|                                                                          |
| +---------------+  +---------------+  +---------------+   +-----------+ |
| | Design System |  | Login Page    |  | Navbar        |   | API Review| |
| | High          |  | Medium        |  | High          |   | High      | |
| | Member 1      |  | Member 2      |  | Member 3      |   | Mentor    | |
| | Due: Dec 10   |  | Due: Dec 12   |  | Due: Dec 08   |   | Dec 07    | |
| +---------------+  +---------------+  +---------------+   +-----------+ |
|                                                                          |
| +---------------+  +---------------+  +---------------+   +-----------+ |
| | Footer Design |  | Dashboard UI  |  | Search API    |   | Auth Flow | |
| | Low           |  | High          |  | Medium        |   | Medium    | |
| | Unassigned    |  | Member 1      |  | Member 2      |   | Mentor    | |
| +---------------+  +---------------+  +---------------+   +-----------+ |
|                                                                          |
| DONE                                                                     |
| +---------------+                                                        |
| | Setup Repo    |                                                        |
| | Completed     |                                                        |
| +---------------+                                                        |
|                                                                          |
+--------------------------------------------------------------------------+
```

### 5.4 Task Creation and Assignment

```text
+------------------------------------------------------------------+
| Create New Task                                            [ X ] |
+------------------------------------------------------------------+
|                                                                  |
| Task Title                                                       |
| +--------------------------------------------------------------+ |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Description                                                      |
| +--------------------------------------------------------------+ |
| |                                                              | |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Acceptance Criteria                                              |
| +--------------------------------------------------------------+ |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Task Type             Priority             Status                |
| +----------------+    +----------------+   +----------------+   |
| | Feature      v |    | High         v |   | Todo         v |   |
| +----------------+    +----------------+   +----------------+   |
|                                                                  |
| Assignee                                                         |
| +--------------------------------------------------------------+ |
| | Select workspace member...                                 v | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Milestone              Due Date                                  |
| +----------------+     +----------------+                       |
| | Select       v |     |                |                       |
| +----------------+     +----------------+                       |
|                                                                  |
| Labels                                                           |
| [ frontend ] [ enhancement ] [ + Add Label ]                     |
|                                                                  |
| Dependencies                                                     |
| [ Select dependent tasks...                                  v ] |
|                                                                  |
|                       [ Cancel ] [ Create Task ]                  |
+------------------------------------------------------------------+
```

### 5.5 Task Details

```text
+--------------------------------------------------------------------------+
| Website Redesign / Task / Implement Login Interface                      |
+--------------------------------------------------------------------------+
|                                                                          |
| Implement Login Interface                       [ Edit ] [ More Options ]|
|                                                                          |
| Status: IN PROGRESS             Priority: HIGH                           |
| Assignee: Member 2              Reporter: Member 1                       |
| Due Date: 12 December           Milestone: Frontend Development          |
|                                                                          |
+--------------------------------------+-----------------------------------+
|                                      |                                   |
| DESCRIPTION                          | TASK INFORMATION                  |
|                                      |                                   |
| Build the login interface and       | Task ID: FRG-024                  |
| integrate the authentication flow. | Created: 05 December              |
|                                      | Updated: 07 December              |
| ACCEPTANCE CRITERIA                  |                                   |
|                                      | Dependencies                      |
| - Login form validates input.       | - Design System                   |
| - Error messages are displayed.     |                                   |
| - Authentication works correctly.  | Subtasks                          |
|                                      | - Create login form               |
| COMMENTS                             | - Add validation                  |
|                                      | - Connect authentication API     |
| Member 1: How is progress?           |                                   |
| Member 2: UI is almost ready.        | LABELS                            |
|                                      | [frontend] [authentication]      |
| [ Write a comment...           ]     |                                   |
| [ Send ]                             |                                   |
+--------------------------------------+-----------------------------------+
| ACTIVITY TIMELINE                                                         |
| - Task created by Member 1                                                |
| - Assigned to Member 2                                                    |
| - Status changed to In Progress                                           |
| - Pull request linked                                                     |
|                                                                          |
+--------------------------------------------------------------------------+
```

---

## 6. Team Chat

### 6.1 Project Chat

```text
+--------------------------------------------------------------------------+
| FORGE CHAT                                                               |
+--------------------------+-----------------------------------------------+
| CONVERSATIONS            | Website Redesign / General                    |
|                          |                                               |
| Search conversations...  | Members: 6                                    |
|                          |                                               |
| Project Channels         | Member 1                       10:30 AM       |
|                          | Has everyone reviewed the new design?        |
| # general                |                                               |
| # development            | Member 2                       10:32 AM       |
| # announcements          | Yes, I have added feedback to the task.       |
|                          |                                               |
| Direct Messages          | Member 3                       10:35 AM       |
|                          | I have pushed the updated code.              |
| Member 2                 |                                               |
| Member 3                 | [ Task: Implement Login ]                     |
| Mentor                   |                                               |
|                          | Member 2                       10:40 AM       |
|                          | PR is ready for review.                      |
|                          |                                               |
|                          |                                               |
|                          | +-------------------------------------------+ |
|                          | | Type a message...                        | |
|                          | +-------------------------------------------+ |
|                          | [ Attach ] [ Link Task ]          [ Send ]   |
+--------------------------+-----------------------------------------------+
```

### 6.2 Direct Messages

```text
+------------------------------------------------------------------+
| Direct Messages                                                  |
+--------------------------+---------------------------------------+
| CONTACTS                 | Member 2                              |
|                          |                                       |
| Search members...        | Online                                |
|                          |                                       |
| Member 1                 | Member 2: Can you review my PR?       |
| Member 2                 |                                       |
| Member 3                 | You: Sure, send me the link.          |
| Mentor                   |                                       |
|                          | Member 2: Here it is.                 |
|                          |                                       |
|                          | [Type a message...]          [Send]   |
+--------------------------+---------------------------------------+
```

**Main functionality:**
- Project channels.
- Direct messages.
- Real-time message delivery.
- Online/offline presence.
- Message history.
- Share task and pull request links.

---

## 7. GitHub Integration

### 7.1 GitHub Integration Page

```text
+--------------------------------------------------------------------------+
| FORGE / WORKSPACE / INTEGRATIONS                                         |
+--------------------------------------------------------------------------+
|                                                                          |
| Integrations                                                             |
|                                                                          |
| GitHub                                                                   |
|                                                                          |
| Connect your GitHub account to link repositories, track pull requests   |
| and view CI status directly inside Forge.                               |
|                                                                          |
| +--------------------------------------------------------------------+   |
| |                                                                    |   |
| |  GitHub                                                            |   |
| |                                                                    |   |
| |  Status: Connected                                                 |   |
| |  Account: github-user                                              |   |
| |  Repositories: 4                                                   |   |
| |                                                                    |   |
| |  [ Manage Connection ]             [ Disconnect ]                  |   |
| |                                                                    |   |
| +--------------------------------------------------------------------+   |
|                                                                          |
| Connected Repositories                                  [ + Add Repo ]   |
|                                                                          |
| Repository              Linked Project             Status               |
| -----------------------------------------------------------------------  |
| github-user/frontend    Website Redesign           Connected            |
| github-user/backend     Backend Development        Connected            |
| github-user/mobile      Mobile Application         Connected            |
|                                                                          |
|                                                                          |
| Pull Request Integration                                                |
| [x] Receive pull request updates                                        |
| [x] Display CI status                                                   |
| [x] Link pull requests to tasks                                         |
| [x] Enable automated code reviews                                       |
|                                                                          |
+--------------------------------------------------------------------------+
```

### 7.2 Project Pull Requests

```text
+--------------------------------------------------------------------------+
| Website Redesign / GitHub                                                |
+--------------------------------------------------------------------------+
|                                                                          |
| Linked Repository: github-user/frontend                                 |
|                                                                          |
| Pull Requests                                      [ + Link Pull Request ]|
|                                                                          |
| PR      Title                  Author       CI Status      Review        |
| -----------------------------------------------------------------------  |
| #24     Login Interface        Member 2     Passed         Pending       |
| #25     Navbar Update          Member 3     Running        Pending       |
| #26     Search Feature         Member 1     Failed         Changes       |
|                                                                          |
|                                                                          |
| Select a pull request to view its details and review history.            |
|                                                                          |
+--------------------------------------------------------------------------+
```

### 7.3 Pull Request Review Details

```text
+--------------------------------------------------------------------------+
| Pull Request #24 – Login Interface                                       |
+--------------------------------------------------------------------------+
|                                                                          |
| Repository: github-user/frontend                                         |
| Linked Task: FRG-024 – Implement Login Interface                         |
| Author: Member 2                                                         |
|                                                                          |
| CI STATUS                                                                |
| +--------------------------------------------------------------------+   |
| | Build: Passed                                                       |   |
| | Tests: Passed                                                       |   |
| | Checks: Passed                                                      |   |
| +--------------------------------------------------------------------+   |
|                                                                          |
| CLAUDE CODE REVIEW                                                       |
|                                                                          |
| Status: Review Completed                                                |
|                                                                          |
| Summary:                                                                |
| - Login validation is implemented.                                     |
| - Error handling needs improvement.                                     |
| - One potential security issue was identified.                          |
|                                                                          |
| Review Timeline                                                         |
| - Pull request opened                                                   |
| - CI checks completed                                                   |
| - Claude review completed                                               |
| - Mentor review pending                                                 |
|                                                                          |
| [ View on GitHub ]                    [ Approve ] [ Request Changes ]    |
|                                                                          |
+--------------------------------------------------------------------------+
```

---

## 8. Notifications

```text
+------------------------------------------------------------------+
| Notifications                                             [ X ]  |
+------------------------------------------------------------------+
|                                                                  |
| Today                                                            |
|                                                                  |
| - Member 2 assigned you a task.                                  |
|   Implement Login Interface                       10:30 AM       |
|                                                                  |
| - Your pull request passed CI checks.                            |
|   PR #24                                           09:45 AM      |
|                                                                  |
| - New comment on your task.                                      |
|   Fix Navigation Issue                             Yesterday     |
|                                                                  |
| - You were added to a project.                                   |
|   Mobile Application                                Yesterday    |
|                                                                  |
|                       [ Mark All as Read ]                       |
|                                                                  |
+------------------------------------------------------------------+
```

---

## 9. Settings

### 9.1 Account Settings

```text
+--------------------------------------------------------------------------+
| FORGE / SETTINGS                                                         |
+----------------------+---------------------------------------------------+
| SETTINGS             | Account Settings                                  |
|                      |                                                   |
| Profile              | Profile Information                              |
| Account              |                                                   |
| Notifications        | Name                                              |
| Appearance           | +-----------------------------------------------+ |
| Workspace            | | Member Name                                   | |
| Security             | +-----------------------------------------------+ |
| Integrations         |                                                   |
|                      | Email                                             |
|                      | +-----------------------------------------------+ |
|                      | | user@email.com                                | |
|                      | +-----------------------------------------------+ |
|                      |                                                   |
|                      | Profile Photo                                    |
|                      | [ Change Photo ]                                 |
|                      |                                                   |
|                      |                   [ Save Changes ]              |
+----------------------+---------------------------------------------------+
```

### 9.2 Workspace Settings

```text
+------------------------------------------------------------------+
| Workspace Settings                                               |
+------------------------------------------------------------------+
|                                                                  |
| Workspace Name                                                   |
| +--------------------------------------------------------------+ |
| | Development Team                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Description                                                      |
| +--------------------------------------------------------------+ |
| | Workspace for development projects and collaboration.        | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Workspace Visibility                                             |
| ( ) Private       ( ) Organisation                               |
|                                                                  |
| Member Permissions                                               |
| - Manage who can create projects.                                |
| - Manage who can invite members.                                 |
| - Configure member roles.                                        |
|                                                                  |
|                       [ Save Changes ]                            |
|                                                                  |
|                       [ Delete Workspace ]                       |
|                                                                  |
+------------------------------------------------------------------+
```

### 9.3 Notification Settings

```text
+------------------------------------------------------------------+
| Notification Preferences                                         |
+------------------------------------------------------------------+
|                                                                  |
| Email Notifications                                              |
| [x] Task assignments                                             |
| [x] Task comments                                                |
| [x] Project updates                                              |
| [ ] Daily project summary                                         |
|                                                                  |
| In-App Notifications                                             |
| [x] Mentions                                                     |
| [x] Pull request updates                                         |
| [x] Review completion                                            |
| [x] Deadline reminders                                           |
|                                                                  |
|                       [ Save Preferences ]                       |
|                                                                  |
+------------------------------------------------------------------+
```

### 9.4 Security Settings

```text
+------------------------------------------------------------------+
| Security Settings                                                |
+------------------------------------------------------------------+
|                                                                  |
| Change Password                                                  |
|                                                                  |
| Current Password                                                 |
| +--------------------------------------------------------------+ |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| New Password                                                     |
| +--------------------------------------------------------------+ |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
| Confirm New Password                                             |
| +--------------------------------------------------------------+ |
| |                                                              | |
| +--------------------------------------------------------------+ |
|                                                                  |
|                       [ Update Password ]                        |
|                                                                  |
| Active Sessions                                                  |
| - Current Session                                                |
| - Other Logged-in Devices                                        |
|                                                                  |
|                       [ Sign Out of All Devices ]                |
|                                                                  |
+------------------------------------------------------------------+
```

---

## 10. Complete User Journey

The main user journey through Forge is:

1. **Authentication:** The user signs in through Channel i or email/password authentication.
2. **Profile Setup:** A new user completes their profile and verifies their email if required.
3. **Workspace Setup:** The user creates a workspace or accepts an invitation to join an existing one.
4. **Team Onboarding:** The workspace owner invites members and assigns workspace roles.
5. **Project Creation:** A workspace member with the required permissions creates a project.
6. **Project Setup:** Members, milestones, repositories and project settings are configured.
7. **Task Management:** Tasks are created, assigned, prioritised and organised on the project board.
8. **Collaboration:** Members discuss tasks through comments, project channels and direct messages.
9. **GitHub Integration:** A repository is connected, pull requests are linked to tasks, and CI updates are displayed.
10. **Code Review:** Claude reviews relevant pull requests, and mentors can inspect the feedback and review the work.
11. **Tracking and Notifications:** Activity timelines and notifications keep members informed about progress.
12. **Settings:** Users and workspace owners manage their profiles, permissions, integrations and preferences.

These screens represent the planned functionality of Forge. Some features, such as email notifications, advanced analytics and additional integrations, may be introduced in later development stages.
