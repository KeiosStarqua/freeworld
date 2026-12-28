import { useRuntime, useRuntimeStore } from '../../app/runtime.tsx'
import {
  Field,
  NumberField,
  SHAPE_STYLES,
  SelectField,
  readCount,
  runCommand,
  useDraftField,
} from './fields.tsx'

const LAND_OPTIONS = [
  ['town', 'Allow village claims'],
  ['open', 'Common land only'],
] as const

const SHAPE_OPTIONS = SHAPE_STYLES.map((style, index) => [String(index), style] as const)

const INGREDIENT_OPTIONS = ['wood', 'stone', 'crystal', 'grain', 'cloth', 'bread', 'plank', 'fiber'].map(
  (k) => [k, k[0].toUpperCase() + k.slice(1)] as const,
)

// Legacy Workshop panel: create a realm and publish a community design recipe.
export function WorkshopPanel() {
  const runtime = useRuntime()
  const hasView = useRuntimeStore((s) => s.view !== null)
  const [newrealm, setNewrealm] = useDraftField('newrealm', '')
  const [seed, setSeed] = useDraftField(
    'seed',
    String(Math.floor(Math.random() * 1000000)),
  )
  const [yieldRate, setYieldRate] = useDraftField('yield', '1')
  const [grow, setGrow] = useDraftField('grow', '2')
  const [land, setLand] = useDraftField('land', 'town')
  const [recipe, setRecipe] = useDraftField('recipe', '')
  const [shape, setShape] = useDraftField('shape', '0')
  const [ingredient, setIngredient] = useDraftField('ingredient', 'wood')
  const [price, setPrice] = useDraftField('price', '2')

  if (!hasView) return null

  const createWorld = () =>
    runtime.commands.createRealm({
      name: newrealm.trim(),
      seed: readCount(seed, 0, 4294967295),
      yieldRate: readCount(yieldRate, 1, 4),
      grow: readCount(grow, 1, 6),
      open: land === 'open',
    })

  const publishRecipe = () =>
    runtime.commands.publishDesign({
      name: recipe.trim(),
      shape: Number(shape.trim() || '0'),
      ingredient: ingredient.trim(),
      cost: readCount(price, 1, 24),
    })

  return (
    <>
      <h2>Create a world</h2>
      <p>Set a new seed and rules. Build a portal to visit it.</p>
      <Field
        id="newrealm"
        label="World name"
        value={newrealm}
        onChange={setNewrealm}
        placeholder="Cloud Harbor"
        maxLength={28}
      />
      <NumberField
        id="seed"
        label="Seed"
        value={seed}
        onChange={setSeed}
        min={0}
        max={4294967295}
      />
      <div className="pair">
        <NumberField
          id="yield"
          label="Yield multiplier"
          value={yieldRate}
          onChange={setYieldRate}
          min={1}
          max={4}
        />
        <NumberField
          id="grow"
          label="Waterings"
          value={grow}
          onChange={setGrow}
          min={1}
          max={6}
        />
      </div>
      <SelectField
        id="land"
        label="Land rules"
        value={land}
        onChange={setLand}
        options={LAND_OPTIONS}
      />
      <button type="button" onClick={() => runCommand(runtime, createWorld)}>
        Create world
      </button>
      <h2>Invent a placeable item</h2>
      <Field
        id="recipe"
        label="Recipe name"
        value={recipe}
        onChange={setRecipe}
        placeholder="Lighthouse crystal"
        maxLength={22}
      />
      <SelectField
        id="shape"
        label="Shape"
        value={shape}
        onChange={setShape}
        options={SHAPE_OPTIONS}
      />
      <div className="pair">
        <SelectField
          id="ingredient"
          label="Ingredient"
          value={ingredient}
          onChange={setIngredient}
          options={INGREDIENT_OPTIONS}
        />
        <NumberField
          id="price"
          label="Cost"
          value={price}
          onChange={setPrice}
          min={1}
          max={24}
        />
      </div>
      <button type="button" onClick={() => runCommand(runtime, publishRecipe)}>
        Publish recipe
      </button>
      <div className="buttons">
        <button
          type="button"
          className="alt"
          onClick={() => runtime.commands.openPanel('Craft')}
        >
          Craft
        </button>
        <button
          type="button"
          className="alt"
          onClick={() => runtime.commands.openPanel('Worlds')}
        >
          Worlds
        </button>
      </div>
    </>
  )
}
