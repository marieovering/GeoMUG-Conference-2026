from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from app.db import get_pool

router = APIRouter(prefix="/vehicles", tags=["vehicles"])

#used for validating the request body when adding a new vehicle
class NewVehicle(BaseModel):
    vehicle_name: str
    has_plow: bool = False
    has_rock_salt: bool = False
    has_salt_brine: bool = False
    has_chlorides: bool = False     


@router.get("")
async def list_vehicles(available: bool = False):
    pool = await get_pool()
    async with pool.acquire() as conn:
        rows = await conn.fetch(
            """
            SELECT v.id, v.vehicle_name,
                v.has_rock_salt, v.has_salt_brine, v.has_chlorides, v.has_plow,
                ARRAY(
                    SELECT o.operator_code FROM operator o
                    WHERE o.assigned_to = v.id AND o.active
                ) AS assigned_operators
            FROM vehicle v
            WHERE NOT $1::boolean
               OR NOT EXISTS (
                   SELECT 1 FROM routing r
                   WHERE r.vehicle_id = v.id AND r.returned_at IS NULL
               )
            ORDER BY v.vehicle_name
            """,
            available,
        )
        return [dict(row) for row in rows]


@router.post("", status_code=201)
async def add_vehicle(body: NewVehicle):
    name = body.vehicle_name.strip()
    if not name:
        raise HTTPException(status_code=422, detail="vehicle name is required")

    pool = await get_pool()
    async with pool.acquire() as conn:
        #check for duplicate vehicle name (case-insensitive)
        dup = await conn.fetchrow("SELECT 1 FROM vehicle WHERE lower(vehicle_name) = lower($1)", name)
        if dup is not None:
            raise HTTPException(status_code=409, detail="a vehicle with that name already exists")
        
        #writes the new vehicle and returns its id and name
        row = await conn.fetchrow(
            """
            INSERT INTO vehicle (vehicle_name, has_plow, has_rock_salt, has_salt_brine, has_chlorides)
            VALUES ($1, $2, $3, $4, $5)
            RETURNING id, vehicle_name
            """,
            name,
            body.has_plow,
            body.has_rock_salt,
            body.has_salt_brine,
            body.has_chlorides,
        )
        return dict(row)
