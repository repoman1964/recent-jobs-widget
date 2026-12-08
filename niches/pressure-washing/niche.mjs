// The pressure-washing trade's words for the widget. Copied from CallCatcher (build-site/niches/pressure-washing/prompts.mjs jobs, pages.mjs postNote).
// Checked by lib.mjs nicheWords() (zod), so a niche missing a piece fails before any model call.
export default {
  jobs: {
    company: 'a pressure-washing company',
    work: 'pressure-washing work (washed siding, a deck or fence, a patio, pavers, a pool deck, a driveway, a walkway, concrete, a storefront, a parking lot, a truck or equipment, a before-and-after, or a crew washing)',
    notWork: 'a selfie, a pet, a screenshot, a flyer, an indoor room, something unrecognizable',
    job: 'the washing job',
    titleExamples: '"Driveway and walkway wash" or "Soft wash of a two-story house"',
    noteFacts: 'the surfaces washed, the size, a soft wash or pressure wash, stains like oil or mildew',
    photoFacts: 'what was washed',
    invented: 'property sizes',
    heldReason: 'not pressure-washing work',
    fallbackSummary: (service) => `We finished this ${service?.toLowerCase() ?? 'wash'} for a customer.`,
  },
  // The owner's phone tool: the example in the note box.
  postNote: "e.g. Driveway and front walk, oil stains near the garage, about 600 sq ft.",
};
