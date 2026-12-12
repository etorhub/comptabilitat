# 23. Alert recipients are addresses

Status: ready
Depends: 22
Touches: src/routes/workspaces/, src/routes/alerts/, src/services/alerts.ts
Screen: Configuració

Story: `SCREENS.md` §7, the Avisos section.

## Do

The Avisos section has a small field for the overdraft threshold (a credit line is a negative number) and recipients as validated e-mail chips. With nobody, the copy says alerts go to the installation's general recipients. Adding and removing a chip saves on its own. There is no Desa button.

## Do not

Do not change when mail is sent. Do not accept a string that is not an e-mail. Do not redo the General section.

## Done when

- Recipients are e-mail chips, and an invalid address is refused with the typed value still on screen.
- An empty list states that the installation recipients are used.
- The threshold saves on its own.

## Verify

Add a bad address and a good one. The bad one stays in the field with an error. Clear the list and read the fallback sentence. Set a threshold and reload.
