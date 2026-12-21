'use client';

import { Checkbox } from '@iconicedu/ui-web/ui/checkbox';
import { Label } from '@iconicedu/ui-web/ui/label';

export type AnnouncementNoticeChoice = { urgent: boolean; askAcknowledgement: boolean };

export const NO_ANNOUNCEMENT_NOTICE: AnnouncementNoticeChoice = {
  urgent: false,
  askAcknowledgement: false,
};

/** Above the composer in announcements, for the people who post them. */
export function AnnouncementOptions({
  value,
  onChange,
}: {
  value: AnnouncementNoticeChoice;
  onChange: (value: AnnouncementNoticeChoice) => void;
}) {
  return (
    <div
      className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 pt-2 text-xs"
      aria-label="Announcement options"
      role="group"
    >
      <div className="flex items-center gap-2">
        <Checkbox
          id="announcement-urgent"
          checked={value.urgent}
          onCheckedChange={(checked) => onChange({ ...value, urgent: checked === true })}
        />
        <Label htmlFor="announcement-urgent" className="text-xs font-normal">
          Urgent: notify people who muted this channel
        </Label>
      </div>
      <div className="flex items-center gap-2">
        <Checkbox
          id="announcement-acknowledge"
          checked={value.askAcknowledgement}
          onCheckedChange={(checked) =>
            onChange({ ...value, askAcknowledgement: checked === true })
          }
        />
        <Label htmlFor="announcement-acknowledge" className="text-xs font-normal">
          Ask people to confirm they’ve read it
        </Label>
      </div>
    </div>
  );
}
