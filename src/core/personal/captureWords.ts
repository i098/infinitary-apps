export function captureRefusedLine(id: string, reason: string): string {
  return `Could not capture "${id}": ${reason}.`;
}

export function noScreenReason(id: string): string {
  return `"${id}" could not be photographed: this computer cannot photograph panels, because only an open window draws them and no Infinitary window can open on a computer with no screen; go on without a picture, and say so in your report`;
}

export function noWindowReason(id: string): string {
  return `"${id}" could not be photographed: the capture found no Infinitary window open on this computer, and only an open window draws the panels; capture again once the captain's window is open`;
}
