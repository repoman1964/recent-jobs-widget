// The cleaning trade's words for the widget. Copied from CallCatcher (build-site/niches/cleaning/prompts.mjs jobs, pages.mjs postNote).
// Checked by lib.mjs nicheWords() (zod), so a niche missing a piece fails before any model call.
export default {
  jobs: {
    company: 'a house-cleaning company',
    work: 'cleaning work (a cleaned room, kitchen, bathroom, floor, appliance, window or office, a before-and-after, or cleaners at work)',
    notWork: 'a selfie, a pet, a screenshot, a flyer, a vehicle, something unrecognizable',
    job: 'the cleaning job',
    titleExamples: '"Move-out clean of a 3-bed house" or "Kitchen deep clean"',
    noteFacts: 'the kind of clean, the home size, extras like the oven',
    photoFacts: 'what was cleaned',
    invented: 'home sizes',
    heldReason: 'not cleaning work',
    fallbackSummary: (service) => `We finished this ${service?.toLowerCase() ?? 'clean'} for a customer.`,
  },
  // The owner's phone tool: the example in the note box.
  postNote: "e.g. Move-out clean, 3-bedroom house, inside the oven and fridge too.",
};
