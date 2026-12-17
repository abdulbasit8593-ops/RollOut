# Synthetic lessons for tests

## Working rules

**WORK-001. Nothing is approved by an agent.**

- Rule: Only a person approves a take.
- Incident: a private chat that must never be stored.
- Detection: the person notices.
- Check today: none
- Software: human.
- Scope: GLOBAL, every ad.
- Source: `memory/approvals.md`

**PIC-002. Prompts stay short.**

- Rule (newest, 12-11): A picture prompt stays under sixty words.
- Incident: another private chat.
- Software: deterministic.
- Scope: category b-roll ads.
- Source: `memory/short.md`

**VID-003. Nobody talks in a silent clip.**

- Rule: A silent b-roll has no speech.
- Software? Vision plus audio.
- Scope: brand Acme Water, all ads
- Source: `memory/silent.md`

**NOTE-004. Say the price.**

- Rule: Ask before paid work and say the price.
- Software: none.
- Scope: everything
