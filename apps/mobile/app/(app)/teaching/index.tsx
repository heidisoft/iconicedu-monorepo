import React, { useMemo } from 'react';
import { ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { SectionIcon } from '@/components/billing/billing-parts';
import { AvailabilitySection } from '@/components/teaching/availability-section';
import { AwaySection } from '@/components/teaching/away-section';
import { CancellationTermsSection } from '@/components/teaching/cancellation-terms-section';
import { ExtraLessonsSection } from '@/components/teaching/extra-lessons-section';
import { NewClassSection } from '@/components/teaching/new-class-section';
import { RatesSection } from '@/components/teaching/rates-section';
import {
  TEACHING_GROUPS,
  teachingSection,
  type TeachingTab,
} from '@/components/teaching/teaching-sections';
import { TutorInviteSection } from '@/components/teaching/tutor-invite-section';
import {
  makeBookingStyles,
  type BookingStyles,
} from '@/lib/billing/booking-screen-styles';
import { useFamilyView } from '@/providers/family-view-provider';
import { useTheme } from '@/providers/theme-provider';

const PAGES: Record<
  TeachingTab,
  React.ComponentType<{ orgId: string; s: BookingStyles }>
> = {
  availability: AvailabilitySection,
  away: AwaySection,
  rates: RatesSection,
  cancellations: CancellationTermsSection,
  extra: ExtraLessonsSection,
  'new-class': NewClassSection,
  invite: TutorInviteSection,
};

/**
 * Teaching: a grouped menu, as the web side menu is, and the page `?tab=` names. A
 * notice opens its page directly, for example `?tab=rates`.
 */
export default function TeachingScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const s = useMemo(() => makeBookingStyles(colors), [colors]);
  const { account } = useFamilyView();
  const orgId = (account?.org_id as string | undefined) ?? '';
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const section = teachingSection(tab);
  const Page = section ? PAGES[section.id] : null;

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.nav}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => router.back()}
          style={s.navBack}
        >
          <ChevronLeft size={24} color={colors.text} />
        </TouchableOpacity>
        <Text style={s.navTitle}>{section?.label ?? 'Teaching'}</Text>
      </View>
      <ScrollView contentContainerStyle={s.scroll} keyboardShouldPersistTaps="handled">
        {section ? (
          <View style={{ gap: 10, paddingHorizontal: 4, paddingBottom: 4 }}>
            <View style={[s.inline, { gap: 14 }]}>
              <SectionIcon
                icon={section.icon}
                background={colors[section.accent[0]]}
                color={colors[section.accent[1]]}
              />
              <Text accessibilityRole="header" style={[s.stepTitle, s.grow]}>
                {section.title}
              </Text>
            </View>
            <Text style={s.muted}>{section.description}</Text>
          </View>
        ) : (
          TEACHING_GROUPS.map(({ label, sections }) => (
            <View key={label} style={{ gap: 8 }}>
              <Text accessibilityRole="header" style={s.sectionLabel}>
                {label}
              </Text>
              <View style={[s.card, { paddingVertical: 6, gap: 0 }]}>
                {sections.map((item, index) => (
                  <React.Fragment key={item.id}>
                    {index ? <View style={s.divider} /> : null}
                    <TouchableOpacity
                      accessibilityRole="button"
                      accessibilityLabel={item.label}
                      accessibilityHint={item.hint}
                      onPress={() =>
                        router.push({
                          pathname: '/(app)/teaching',
                          params: { tab: item.id },
                        } as never)
                      }
                      style={[s.inline, { gap: 14, paddingVertical: 14 }]}
                    >
                      <SectionIcon
                        icon={item.icon}
                        background={colors[item.accent[0]]}
                        color={colors[item.accent[1]]}
                      />
                      <View style={s.optionBody}>
                        <Text style={s.optionTitle}>{item.label}</Text>
                        <Text style={s.muted}>{item.hint}</Text>
                      </View>
                      <ChevronRight size={20} color={colors.textMuted} />
                    </TouchableOpacity>
                  </React.Fragment>
                ))}
              </View>
            </View>
          ))
        )}
        {orgId && Page ? <Page orgId={orgId} s={s} /> : null}
      </ScrollView>
    </SafeAreaView>
  );
}
