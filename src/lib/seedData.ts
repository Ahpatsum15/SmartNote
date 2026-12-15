import { CitationEntry, InkStroke, PdfDocumentRecord, ResearchNote } from "../types/vault";

// Helper to draw clean vector handwritten diagram strokes on the virtual 1200x1600 page
function makeLineStroke(
  id: string,
  points: Array<[number, number]>,
  color = "#1E3A8A",
  width = 3.2,
  tool: "pen" | "fineliner" | "highlighter" = "pen",
  opacity = 1
): InkStroke {
  return {
    id,
    tool,
    color,
    width,
    opacity,
    points: points.map(([x, y]) => ({ x, y, p: 0.6 })),
  };
}

export const SEED_CITATIONS: CitationEntry[] = [
  {
    id: "cit-kaplan-2020",
    citeKey: "kaplan2020scaling",
    title: "Scaling Laws for Neural Language Models",
    authors: ["Jared Kaplan", "Sam McCandlish", "Tom Henighan", "Tom B. Brown", "Dario Amodei"],
    year: 2020,
    venue: "arXiv preprint arXiv:2001.08361",
    doi: "10.48550/arXiv.2001.08361",
    abstract:
      "Empirical scaling laws showing cross-entropy loss scales as a power-law with model size, dataset size, and compute.",
    tags: ["scaling-laws", "transformers"],
    createdAt: Date.now() - 86400000 * 6,
  },
  {
    id: "cit-elhage-2022",
    citeKey: "elhage2022superposition",
    title: "Toy Models of Superposition",
    authors: ["Nelson Elhage", "Tristan Hume", "Catherine Olsson", "Nicholas Schiefer", "Chris Olah"],
    year: 2022,
    venue: "Transformer Circuits Thread",
    url: "https://transformer-circuits.pub/2022/toy_model/index.html",
    abstract:
      "Demonstrates how neural networks pack more features than dimensions by arranging feature directions in nearly orthogonal polytopes.",
    tags: ["interpretability", "superposition"],
    createdAt: Date.now() - 86400000 * 5,
  },
  {
    id: "cit-bricken-2023",
    citeKey: "bricken2023monosemanticity",
    title: "Towards Monosemanticity: Decomposing Language Models With Dictionary Learning",
    authors: ["Trenton Bricken", "Adly Templeton", "Joshua Batson", "Brian Chen", "Chris Olah"],
    year: 2023,
    venue: "Transformer Circuits Thread",
    url: "https://transformer-circuits.pub/2023/monosemantic-features/index.html",
    abstract:
      "Applies sparse autoencoders to extract interpretable monosemantic features from polysemantic MLP neurons.",
    tags: ["sparse-autoencoders", "interpretability"],
    createdAt: Date.now() - 86400000 * 3,
  },
];

export const SEED_NOTES: ResearchNote[] = [
  {
    id: "note-scaling-laws",
    title: "Neural Scaling Laws & Compute Frontiers",
    folder: "Literature",
    paperTemplate: "grid",
    paperTint: "cream",
    paperSpacing: "medium",
    showMarginLine: true,
    tags: ["scaling-laws", "empirical", "compute"],
    content: `## Core Empirical Findings

Power-law predictability holds across seven orders of magnitude in compute [@kaplan2020scaling]. Loss decays smoothly as:

$$
L(N) = \\left(\\frac{N_c}{N}\\right)^{\\alpha_N}
$$

- Model parameter count $N$ increases (non-embedding parameters)
- Training token budget $D$ scales proportionally
- Compute allocation $C \\approx 6ND$ remains on the Pareto frontier

## Open Research Questions

1. Does [[Superposition Hypothesis]] impose a geometric bottleneck on feature capacity per parameter?
2. How do sparse representations in [[Sparse Autoencoders Lab]] shift effective parameter efficiency?

> Key Insight: Architectural micro-tweaks matter far less than smooth capacity scaling until representation bottlenecks saturate.`,
    strokes: [
      // Sketch of a power-law log-log curve on the right side of the grid page
      makeLineStroke("s1-ax-y", [[680, 180], [680, 440]], "#334155", 3),
      makeLineStroke("s1-ax-x", [[680, 440], [1080, 440]], "#334155", 3),
      makeLineStroke(
        "s1-curve",
        [
          [710, 210],
          [780, 270],
          [860, 325],
          [960, 375],
          [1055, 415],
        ],
        "#254EDB",
        4
      ),
      makeLineStroke(
        "s1-hl",
        [
          [750, 295],
          [940, 295],
        ],
        "#F59E0B",
        18,
        "highlighter",
        0.35
      ),
    ],
    ocrText: "Log-log power law decay L(C) ~ C^(-alpha). Compute frontier sketch: Compute C vs Validation Loss.",
    ocrKeywords: ["power law", "compute frontier", "validation loss"],
    ocrEquations: ["L(C) \\sim C^{-\\alpha}"],
    createdAt: Date.now() - 86400000 * 5,
    updatedAt: Date.now() - 86400000 * 1,
  },
  {
    id: "note-superposition",
    title: "Superposition Hypothesis",
    folder: "Theory",
    paperTemplate: "dotted",
    paperTint: "white",
    paperSpacing: "medium",
    showMarginLine: false,
    tags: ["interpretability", "geometry", "features"],
    content: `## Polysemanticity via Compressed Sensing

When features are sparse ($S \\ll 1$), a network with $m$ hidden dimensions can represent $n \\gg m$ features by embedding them as nearly orthogonal unit vectors [@elhage2022superposition].

### Connections
- Directly motivates dictionary learning in [[Sparse Autoencoders Lab]]
- Explains why scaling laws in [[Neural Scaling Laws & Compute Frontiers]] remain smooth even as concepts proliferate
- Compare with [[Circuit Attribution Sketch]] for attention-head composition`,
    strokes: [
      // Sketch of 5-pointed feature vector directions in 2D projection
      makeLineStroke("s2-c1", [[880, 320], [880, 175]], "#254EDB", 3),
      makeLineStroke("s2-c2", [[880, 320], [1015, 270]], "#0F766E", 3),
      makeLineStroke("s2-c3", [[880, 320], [965, 435]], "#B45309", 3),
      makeLineStroke("s2-c4", [[880, 320], [790, 430]], "#BE123C", 3),
      makeLineStroke("s2-c5", [[880, 320], [745, 265]], "#4338CA", 3),
    ],
    ocrText: "5 nearly orthogonal feature vectors packed into 2D subspace (pentagon geometry).",
    ocrKeywords: ["orthogonal vectors", "pentagon geometry", "compressed sensing"],
    ocrEquations: ["W^T W \\approx I + \\text{interference}"],
    createdAt: Date.now() - 86400000 * 4,
    updatedAt: Date.now() - 86400000 * 1,
  },
  {
    id: "note-sae-lab",
    title: "Sparse Autoencoders Lab",
    folder: "Lab Notes",
    paperTemplate: "cornell",
    paperTint: "cream",
    paperSpacing: "medium",
    showMarginLine: true,
    tags: ["sparse-autoencoders", "experiments", "mechanistic"],
    content: `## Experimental Protocol (Run 04)

Using an overcomplete dictionary ($d_{\\text{sae}} = 16 \\times d_{\\text{mlp}}$) trained with an $L_1$ sparsity penalty [@bricken2023monosemanticity].

### Observations
- Dead latents drop below 3.2% with resampling every 25k steps
- Monosemanticity score improves markedly compared to baseline PCA
- Cross-check feature splitting behavior against [[Superposition Hypothesis]] and [[Research Synthesis Memo]]`,
    strokes: [
      makeLineStroke("s3-box1", [[400, 220], [560, 220], [560, 310], [400, 310], [400, 220]], "#1E293B", 2.5),
      makeLineStroke("s3-arr1", [[560, 265], [680, 265]], "#254EDB", 3),
      makeLineStroke("s3-box2", [[680, 180], [900, 180], [900, 350], [680, 350], [680, 180]], "#254EDB", 2.5),
      makeLineStroke("s3-arr2", [[900, 265], [1020, 265]], "#254EDB", 3),
    ],
    ocrText: "Encoder x -> W_enc -> ReLU(z) sparse bottleneck (16x) -> W_dec -> x_hat reconstruction.",
    ocrKeywords: ["encoder", "sparse bottleneck", "reconstruction"],
    ocrEquations: ["L = ||x - x_hat||_2^2 + lambda ||z||_1"],
    createdAt: Date.now() - 86400000 * 2,
    updatedAt: Date.now() - 3600000 * 8,
  },
  {
    id: "note-circuit-sketch",
    title: "Circuit Attribution Sketch",
    folder: "Lab Notes",
    paperTemplate: "lined",
    paperTint: "slate",
    paperSpacing: "wide",
    showMarginLine: true,
    tags: ["circuits", "attention", "mechanistic"],
    content: `## Induction Head Path Patching

Measuring direct and indirect effects across residual stream layers.

- Key-query composition links Layer 1 previous-token head to Layer 2 induction head
- Downstream features feed into dictionary latents studied in [[Sparse Autoencoders Lab]]
- Grounded in [[Superposition Hypothesis]]`,
    strokes: [
      makeLineStroke("s4-node1", [[260, 240], [420, 240]], "#0F766E", 3.5),
      makeLineStroke("s4-node2", [[420, 240], [580, 360]], "#254EDB", 3.5),
      makeLineStroke("s4-node3", [[580, 360], [820, 360]], "#0F766E", 3.5),
    ],
    ocrText: "L1 prev-token head -> QK composition -> L2 induction head -> logits.",
    ocrKeywords: ["induction head", "QK composition", "residual stream"],
    ocrEquations: [],
    createdAt: Date.now() - 86400000 * 2,
    updatedAt: Date.now() - 3600000 * 4,
  },
  {
    id: "note-synthesis-memo",
    title: "Research Synthesis Memo",
    folder: "Synthesis",
    paperTemplate: "blank",
    paperTint: "white",
    paperSpacing: "medium",
    showMarginLine: false,
    tags: ["synthesis", "roadmap"],
    content: `## Milestone Synthesis

Connecting macro-level predictability from [[Neural Scaling Laws & Compute Frontiers]] with micro-level dictionary decomposition in [[Sparse Autoencoders Lab]].

### Action Items
1. Annotate the scaling paper PDF in PDF Studio and extract margin notes
2. Verify BibTeX keys [@kaplan2020scaling] and [@bricken2023monosemanticity] before exporting seminar PDF
3. Review [[Circuit Attribution Sketch]] for induction head ablation figures`,
    strokes: [],
    ocrText: "",
    ocrKeywords: [],
    ocrEquations: [],
    createdAt: Date.now() - 3600000 * 3,
    updatedAt: Date.now() - 3600000 * 1,
  },
];

// Generates a real 2-page sample academic PDF in memory using jsPDF so PDF Studio works immediately
export async function createSampleResearchPdf(): Promise<PdfDocumentRecord> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "pt", format: "letter" });

  // Page 1
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("Empirical Scaling Laws & Sparse Feature Geometry", 60, 72);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(11);
  doc.setTextColor(80, 80, 90);
  doc.text("Working Research Preprint  |  Laboratory for Mechanistic Modeling (2026)", 60, 96);

  doc.setDrawColor(210, 214, 220);
  doc.line(60, 112, 552, 112);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(20, 24, 31);
  doc.text("Abstract", 60, 138);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  const absLines = doc.splitTextToSize(
    "Across large-scale transformer architectures, validation cross-entropy loss exhibits remarkably smooth power-law scaling with model parameters N, dataset tokens D, and compute budget C. Simultaneously, mechanistic dictionary learning reveals that dense MLP layers encode far more conceptual features than neurons via superposition. In this study, we bridge macro-level scaling trajectories with micro-level monosemantic feature density.",
    492
  );
  doc.text(absLines, 60, 158);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("1. Introduction & Power-Law Formulation", 60, 244);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  const p1Lines = doc.splitTextToSize(
    "When training is not bottlenecked by data or parameter count, test loss follows L(N) = (N_c / N)^alpha_N with exponent alpha_N near 0.076. Understanding why empirical curves remain smooth despite discrete algorithmic phase transitions—such as induction head formation—requires inspecting feature geometry in the residual stream.",
    492
  );
  doc.text(p1Lines, 60, 264);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("2. Superposition & Dictionary Capacity", 60, 344);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  const p2Lines = doc.splitTextToSize(
    "Sparse autoencoders (SAEs) project hidden activations h in R^d into an overcomplete latent space z = ReLU(W_enc (h - b_dec) + b_enc) where latent dimension M = 16d. By penalizing the L1 norm of z, features previously entangled in polysemantic neurons separate into crisp, interpretable directions with minimal reconstruction distortion.",
    492
  );
  doc.text(p2Lines, 60, 364);

  // Simple illustrative figure box on page 1
  doc.setDrawColor(180, 190, 205);
  doc.rect(60, 440, 492, 160);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("Figure 1: Reconstruction MSE vs. L0 Sparsity across 4x, 8x, and 16x Expansion Factors", 76, 462);
  doc.setDrawColor(37, 78, 219);
  doc.setLineWidth(1.5);
  doc.line(95, 565, 220, 515);
  doc.line(220, 515, 360, 492);
  doc.line(360, 492, 510, 482);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.text("L0 Active Features ->", 260, 586);

  // Page 2
  doc.addPage();
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(20, 24, 31);
  doc.text("3. Experimental Observations & Ablation Protocol", 60, 72);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(10.5);
  const p3Lines = doc.splitTextToSize(
    "We evaluate feature splitting across 4x, 16x, and 64x dictionary expansion ratios. Notably, resampling dead latents every 25,000 optimization steps prevents feature collapse and reduces unexplained variance by 14.2%. Future work should test whether feature splitting rates track the empirical scaling exponent directly.",
    492
  );
  doc.text(p3Lines, 60, 94);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.text("References", 60, 190);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.text("[1] Kaplan, J., et al. (2020). Scaling Laws for Neural Language Models.", 60, 212);
  doc.text("[2] Elhage, N., et al. (2022). Toy Models of Superposition.", 60, 230);
  doc.text("[3] Bricken, T., et al. (2023). Towards Monosemanticity via Dictionary Learning.", 60, 248);

  const arrayBuffer = doc.output("arraybuffer");

  return {
    id: "pdf-sample-scaling",
    title: "Empirical Scaling Laws & Sparse Feature Geometry",
    fileName: "scaling_and_superposition_2026.pdf",
    citationId: "cit-kaplan-2020",
    pageCount: 2,
    data: arrayBuffer,
    annotations: [
      {
        id: "ann-seed-1",
        page: 1,
        kind: "highlight",
        color: "#F59E0B",
        rect: { x: 0.095, y: 0.305, w: 0.78, h: 0.045 },
        text: "test loss follows L(N) = (N_c / N)^alpha_N with exponent alpha_N near 0.076",
        linkedNoteId: "note-scaling-laws",
        createdAt: Date.now() - 86400000,
      },
      {
        id: "ann-seed-2",
        page: 1,
        kind: "note",
        color: "#254EDB",
        rect: { x: 0.75, y: 0.44, w: 0.04, h: 0.04 },
        text: "Compare 16x SAE expansion ratio here with Run 04 in Sparse Autoencoders Lab.",
        linkedNoteId: "note-sae-lab",
        createdAt: Date.now() - 43200000,
      },
    ],
    updatedAt: Date.now() - 43200000,
  };
}
