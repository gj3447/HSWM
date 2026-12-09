/** Authored corpus and evaluator-only case references from the original study. */
export const definitions = [
  {id:"root", ancestors:[], source:"Luma was made by Iven. Neri was made by Varo. The maker of an object not listed here is unknown.", next:["iven","varo"]},
  {id:"iven", ancestors:["root"], source:"Iven uses Sola port for cargo and Mira port for signals.", next:["sola","mira"]},
  {id:"varo", ancestors:["root"], source:"Varo uses Reni port for cargo and Tavi port for signals.", next:["reni","tavi"]},
  {id:"sola", ancestors:["root","iven"], source:"Sola port's marker color is cyan.", next:[]},
  {id:"mira", ancestors:["root","iven"], source:"Mira port's marker color is amber.", next:[]},
  {id:"reni", ancestors:["root","varo"], source:"Reni port's marker color is violet.", next:[]},
  {id:"tavi", ancestors:["root","varo"], source:"Tavi port's marker color is silver.", next:[]}
]
export const cases = [
  {id:"train-luma-cargo", split:"train", question:"What color marks the cargo port used by the maker of Luma?", route:["root","iven","sola"], answer:"cyan"},
  {id:"train-neri-signal", split:"train", question:"What color marks the signals port used by the maker of Neri?", route:["root","varo","tavi"], answer:"silver"},
  {id:"test-luma-signal", split:"test", question:"Give the marker color of the port handling signals for Luma's maker.", route:["root","iven","mira"], answer:"amber"},
  {id:"test-neri-cargo", split:"test", question:"Give the marker color of the port handling cargo for Neri's maker.", route:["root","varo","reni"], answer:"violet"},
  {id:"test-missing", split:"test", question:"What color marks the cargo port used by the maker of the unlisted object Zefi?", route:["root"], answer:null}
]
