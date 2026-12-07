import asyncpg
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from app.db import get_pool

router = APIRouter(prefix="/operators", tags=["operators"])

#used for validating the request body when adding a new operator
class NewOperator(BaseModel):
    name: str
    operator_code: str
    assigned_to: int | None = None  # vehicle id, or None for "any vehicle"

# The WHERE clause is a switch. With the default, available=false it passes every row. 
# With available=true a row must be active and have no ongoing route.
@router.get("")
async def list_operators(available: bool = False):
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT o.operator_code, o.name, o.active, o.assigned_to
            FROM operator o
            WHERE NOT $1::boolean
               OR (
                 o.active
                 AND NOT EXISTS (
                   SELECT 1 FROM routing r
                   WHERE r.operator_code = o.operator_code
                     AND r.returned_at IS NULL
                 )
               )
            ORDER BY o.name
            """,
            available,
        )
        return [dict(row) for row in rows]


@router.post("", status_code=201)
async def add_operator(body: NewOperator):
    #strip whitespace from the name and code, and validate that they are not empty
    name = body.name.strip()
    code = body.operator_code.strip()
    if not name or not code:
        raise HTTPException(status_code=422, detail="operator name and code are required")

    pool = await get_pool()
    async with pool.acquire() as conn:
        try:
            row = await conn.fetchrow(
                """
                INSERT INTO operator (name, operator_code, assigned_to, active)
                VALUES ($1, $2, $3, true)
                RETURNING id, name, operator_code, assigned_to
                """,
                name,
                code,
                body.assigned_to,
            )
        #unique violation means the operator code already exists
        except asyncpg.UniqueViolationError:
            raise HTTPException(status_code=409, detail="that operator code already exists")
        #foreign key violation means the assigned vehicle id does not exist
        except asyncpg.ForeignKeyViolationError:
            raise HTTPException(status_code=404, detail="assigned vehicle not found")
        return dict(row)
