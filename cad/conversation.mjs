import { validateRecipe, instructions } from './recipe.mjs'

function message(value, n) {
  if (typeof value !== 'string' || !value.trim() || value.length > n)
    throw new Error('Invalid or oversized message.')
  return value.trim()
}

export function makePrompt({ prompt, recipe, history = [], repair }) {
  if (!Array.isArray(history)) throw new Error('Invalid history.')
  const context = {
    history: history.slice(-8).map((turn) => ({
      request: message(turn.request, 4000),
      response: message(turn.response, 1600),
    })),
    currentRecipe: recipe ? validateRecipe(recipe) : null,
    request: message(prompt, 4000),
  }
  if (repair) {
    context.failedAttempt = { recipe: validateRecipe(repair.recipe), error: message(repair.error, 500) }
    context.task =
      'Repair the failed attempt, respecting the user request. Return a complete corrected recipe.'
  }
  if (JSON.stringify(context).length > 100000) throw new Error('Project context is too large.')
  return instructions + '\n\nDesign input:\n' + JSON.stringify(context)
}

export function parseReply(raw) {
  let result
  try {
    const text = message(raw, 100000)
    result = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  } catch {
    throw new Error('Expected a JSON part. Ask the agent to return the complete recipe as JSON.')
  }
  if (result?.question) return { question: message(result.question, 1600) }
  return {
    title: message(result?.title, 90),
    summary: message(result?.summary, 1600),
    recipe: validateRecipe(result?.recipe),
  }
}
