export const sectionConfirmed = `(coalesce(owner.planning_confirmed_sections, '[]'::jsonb) ? s.section_number
  OR coalesce(status.status, s.status) = '已确认')`;
