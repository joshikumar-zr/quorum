# Quorum reference comparison

Based on public product descriptions and project READMEs, not paid account tests or model quality benchmarks. The focus is the local council workflow rather than cloning hosted services.

| Reference | What Quorum already had | Added or improved | Remaining differences |
| --- | --- | --- | --- |
| [LLM Board](https://llmboard.app/) | Parallel answers, critique, attachments and synthesis | Optional blind scoring and up to seven configured seats | Text attachments only. No shared live room or pinned whiteboard |
| [PolyCog](https://polycog.io/) | Multi-round rebuttals and provider keys | Side-by-side replies, follow-up drafts and optional Grok and DeepSeek routes | No hosted preview, image analysis or narration. Follow-ups carry the last brief and verdict rather than the full chat |
| [Convergence](https://convergenceai.dev/) | Early stopping on unanimous agreement | Up to seven rounds within the call budget | Local browser instead of a Windows application. Agreement is self-reported, not a guarantee |
| [Perplexity Model Council](https://www.perplexity.ai/help-center/en/articles/13641704-what-is-model-council) | Independent first opinions and synthesis | Optional synthesis-only judge, unique contributions, explicit dissent and Crossref records | No general web index, full-text retrieval or automatic fact verification |
| [Karpathy's LLM Council](https://github.com/karpathy/llm-council) | Lettered seats and a chair | Randomised peer labels, validated ballots, mean scores, vote counts and review reasons available to the chair | Scores apply to final drafts only. Self-reviews excluded. Writing style may identify an author |
| [Brainstorm MCP](https://github.com/spranab/brainstorm-mcp) | Authenticated CLI dispatch, context and MCP | Quick verdict, optional Ollama, probing challenge prompts | Uses the local server rather than hosted model sampling or automatic chat capture |
| [Council MCP](https://github.com/harneet2512/council-mcp) | Custom roles, notes, guided pauses and Markdown export | Searchable history, explicit opposing positions and decision criteria | No forced stance locking or recruitment during a round |
| [E3D Pilot](https://github.com/spacepacket1/e3d-pilot) | CLI, MCP, failure handling, local transcripts | Named seat mapping, quick and thorough workflows, optional publication metadata and MCP prompts | No repo execution, PR pipeline, public gallery or automatic spending. Dissent is model-written, not a calibrated consensus metric |

The existing default is still three rounds plus one synthesis call. Extra scoring and external publication lookups require explicit selection. Scores describe preference among drafts rather than truth. A losing answer may still contain a decisive objection.
