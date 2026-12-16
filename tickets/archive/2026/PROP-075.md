---
id: PROP-075
type: proposal
title: ticket combine maps a moved question's FROM#Qn cite to its new question in INTO
status: done
stage: null
touches: [TKT-012]
violates: []
depends_on: []
changed: [TKT-012/R8, TKT-012/S9]
questions: []
---
Follow-up from PROP-069's review. TKT-012/R7 maps a moved question's cite of FROM's bare ID to INTO's ID. A cite of a FROM question (`FROM#Q2`) is left as is, and can still make INTO fail its schema after the move, as the bare ID did before PROP-069. When a question moves, a `FROM#Qn` cite becomes the `INTO#Qm` that question n was renumbered to. Test it through `spec ticket combine` and a reparse of INTO.
