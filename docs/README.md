# Documentation Hub

## Purpose

This is the canonical index for engineering documentation in the IconicEdu monorepo.

## Intended Audience

Internal engineers, operators, and AI assistants.

## Last Updated

2026-10-04

## Related Docs

- [Repo README](../README.md)
- [Contributing](../CONTRIBUTING.md)
- [AI Entry File](../AGENTS.md)

## Start Here

### New Engineer

- [Local Setup](getting-started/setup.md)
- [Development Workflow](getting-started/development-workflow.md)
- [Contributing](../CONTRIBUTING.md)
- [Architecture Overview](codebase/ARCHITECTURE.md)
- [Conventions](codebase/CONVENTIONS.md)

### Feature Developer

- [Architecture Overview](codebase/ARCHITECTURE.md)
- [Codebase Structure](codebase/STRUCTURE.md)
- [Conventions](codebase/CONVENTIONS.md)
- [Architecture Decisions](decisions/README.md)

### Mobile Engineer

- [Local Setup](getting-started/setup.md)
- [Development Workflow](getting-started/development-workflow.md)
- [Architecture Overview](codebase/ARCHITECTURE.md)
- [Deployment](operations/deployment.md)

### Operator

- [Deployment](operations/deployment.md)
- [Reminders Runbook](operations/reminders.md)
- [Class Archive Lifecycle](operations/class-archive-lifecycle.md)
- [Mobile Profile and Family Management](operations/profile-family-management.md)
- [Parent Referrals](operations/parent-referrals.md)
- [Tutoring Booking and Billing](operations/tutoring-booking-billing.md)
- [Notification Job Retention](operations/notification-retention.md)
- [Deleted Message Retention](operations/deleted-message-retention.md)
- [Audit Log And Application Logs](operations/audit-log.md)
- [Channel Audiences And Announcements](operations/channel-audiences.md)
- [Support Queue](operations/support-queue.md)
- [Dedicated Staff](operations/dedicated-staff.md)
- [Family Life Cycle](operations/family-life-cycle.md)
- [Tutor Options](operations/tutor-options.md)
- [Lesson Counts](operations/lesson-counts.md)
- [Tutor Invitation Links](operations/tutor-invitation-links.md)
- [Extra Lesson Proposals](operations/extra-lesson-proposals.md)
- [New Class Offers](operations/new-class-offers.md)
- [Message Reports And Moderation](operations/message-reports.md)
- [Community Channels](operations/community-channels.md)
- [Gifts To Tutors](operations/tutor-gifts.md)
- [Organization Add-ons](operations/org-add-ons.md)
- [Local Event Pipeline Testing](operations/local-event-pipeline-testing.md)

### AI Agent

- [Root AGENTS Entry](../AGENTS.md)
- [Canonical AI Guidance](internal/ai/agents.md)

## Sections

### Getting Started

- [Setup](getting-started/setup.md)
- [Development Workflow](getting-started/development-workflow.md)
- [Contributing](../CONTRIBUTING.md)

### Codebase Reference

- [Stack](codebase/STACK.md)
- [Structure](codebase/STRUCTURE.md)
- [Architecture](codebase/ARCHITECTURE.md)
- [Conventions](codebase/CONVENTIONS.md)
- [Integrations](codebase/INTEGRATIONS.md)
- [Classroom Whiteboard](codebase/CLASSROOM_WHITEBOARD.md)
- [Zoom Video SDK Integration](codebase/ZOOM_VIDEO_SDK_INTEGRATION.md)
- [Collaborative Screen Annotations](codebase/SCREEN_ANNOTATIONS.md)
- [Zoom Video SDK UX Parity](codebase/ZOOM_VIDEO_SDK_UX_PARITY.md)
- [Mobile Guided Tours](codebase/MOBILE_TOURS.md)
- [Feature Flag Inventory](codebase/FEATURE_FLAGS.md)
- [Testing](codebase/TESTING.md)
- [Concerns](codebase/CONCERNS.md)

### Operations

- [Deployment](operations/deployment.md)
- [Reminders Runbook](operations/reminders.md)
- [Class Archive Lifecycle](operations/class-archive-lifecycle.md)
- [Mobile Profile and Family Management](operations/profile-family-management.md)
- [Local Event Pipeline Testing](operations/local-event-pipeline-testing.md)
- [Push Notifications](operations/push-notifications.md)
- [Push Notification Catalog](operations/push-notification-catalog.md)
- [Schedule Event Flow](operations/schedule-event-flow.md)
- [Tutoring Booking and Billing](operations/tutoring-booking-billing.md)
- [Turnstile Attack Protection](operations/turnstile.md)

### Testing

- [Mobile Manual Test Plan](testing/mobile-test-plan.md)
- [Web Playwright Guide](../apps/web/e2e/README.md)
- [Channel Message Audience E2E Testing](getting-started/message-audience-testing.md)

### Decisions

- [ADR Index](decisions/README.md)

### Internal AI

- [AI Guidance](internal/ai/agents.md)

## Documentation Maintenance

- Update docs in the same PR as the behavior they describe.
- Treat tracked configuration, package scripts, migrations, and workflow files as the source of truth for exact values.
- Use repository-relative links; never commit machine-specific absolute paths.
- Change `Last Updated` only after reviewing the complete document.
- Add new canonical pages to this hub and keep subsystem runbooks beside the code they operate.
- Track planned work and point-in-time audit findings in GitHub issues instead of `docs/todos` or `docs/reports`.
- Remove superseded pages and their inbound links rather than keeping an unlabeled archive in the current documentation tree.
